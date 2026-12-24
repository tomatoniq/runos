"""Water outlines (sea, lakes, rivers) and the city centre point for the city heatmaps.

Data: OpenStreetMap via the public Overpass API, © OpenStreetMap contributors (ODbL).
Each city is fetched once, in the background, and stored. Only a rounded box around
the city is sent, never anything about the runs.
"""

from __future__ import annotations

import math
import threading
import time
from datetime import datetime, timezone
from typing import Any

import requests
from shapely import make_valid
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box
from shapely.ops import linemerge, polygonize, unary_union

from app.db.models import CityWater
from app.db.session import SessionLocal
from app.wrapped.service import haversine_km, load_year_activities, top_city_centres
from app.wrapped.tracks import encode

OVERPASS_URL = "https://overpass-api.de/api/interpreter"
HALF_SIZE_KM = 40.0
CENTRE_REACH_M = 20_000
VILLAGE_EXTRA_KM = 5.0
MATCH_KM = 12.0  # a city's centre drifts a little as runs are added
MIN_AREA_KM2 = 0.03
SIMPLIFY_DEG = 0.00018  # ~20 m
RETRY_AFTER_S = 600.0

LatLng = tuple[float, float]

_lock = threading.Lock()
_last_attempt = 0.0


def city_box(lat: float, lng: float) -> tuple[float, float, float, float]:
    """(south, west, north, east)"""
    dy = HALF_SIZE_KM / 111.2
    dx = dy / math.cos(math.radians(lat))
    return round(lat - dy, 2), round(lng - dx, 2), round(lat + dy, 2), round(lng + dx, 2)


def _coords(geometry: list[dict | None] | None) -> list[tuple[float, float]]:
    return [(p["lon"], p["lat"]) for p in geometry or [] if p]


def _polygons(shape) -> list[Polygon]:
    if shape.is_empty:
        return []
    if isinstance(shape, Polygon):
        return [shape]
    return [p for g in getattr(shape, "geoms", []) for p in _polygons(g)]


def _sea(coast: list[LineString], area: Polygon) -> list[Polygon]:
    """Close the coastline against the box. OSM draws coastlines with water on the right."""
    if not coast:
        return []
    faces = list(polygonize(unary_union([line.intersection(area) for line in coast] + [area.exterior])))
    votes = [0.0] * len(faces)
    for line in coast:
        points = list(line.coords)
        for (ax, ay), (bx, by) in zip(points, points[1:]):
            length = math.hypot(bx - ax, by - ay)
            if not length:
                continue
            step = min(1e-5, length / 4)
            mx, my = (ax + bx) / 2, (ay + by) / 2
            ox, oy = (by - ay) / length * step, -(bx - ax) / length * step
            for side in (1, -1):
                probe = Point(mx + side * ox, my + side * oy)
                for i, face in enumerate(faces):
                    if face.contains(probe):
                        votes[i] += side * length
                        break
    return [face for face, vote in zip(faces, votes) if vote > 0]


def build_water(elements: list[dict[str, Any]], bounds: tuple[float, float, float, float]) -> dict[str, Any]:
    """{"areas": [[ring, ...], ...], "rivers": [line, ...]} as encoded polylines."""
    south, west, north, east = bounds
    area = box(west, south, east, north)
    shapes: list[Any] = []
    coast: list[LineString] = []
    rivers: list[LineString] = []
    for el in elements:
        tags = el.get("tags") or {}
        if el["type"] == "relation":
            lines: dict[str, list[LineString]] = {"outer": [], "inner": []}
            for member in el.get("members", []):
                points = _coords(member.get("geometry"))
                if len(points) > 1:
                    lines["inner" if member.get("role") == "inner" else "outer"].append(LineString(points))
            outer = unary_union(list(polygonize(unary_union(lines["outer"])))) if lines["outer"] else MultiPolygon()
            if lines["inner"]:
                outer = outer.difference(unary_union(list(polygonize(unary_union(lines["inner"])))))
            shapes.append(outer)
            continue
        points = _coords(el.get("geometry"))
        if len(points) < 2:
            continue
        if tags.get("natural") == "coastline":
            coast.append(LineString(points))
        elif tags.get("waterway") == "river":
            rivers.append(LineString(points))
        elif len(points) > 3 and points[0] == points[-1]:
            shapes.append(make_valid(Polygon(points)))
    merged = linemerge(coast) if len(coast) > 1 else (coast[0] if coast else None)
    if merged is not None:
        shapes += _sea([merged] if isinstance(merged, LineString) else list(merged.geoms), area)
    water = unary_union([p for s in shapes for p in _polygons(s)]).intersection(area)

    km2 = 111.2**2 * math.cos(math.radians((south + north) / 2))
    ring = lambda r: encode((y, x) for x, y in r.coords)  # noqa: E731
    areas = [
        [ring(p.exterior)] + [ring(h) for h in p.interiors if Polygon(h).area * km2 >= MIN_AREA_KM2]
        for p in _polygons(water.simplify(SIMPLIFY_DEG))
        if p.area * km2 >= MIN_AREA_KM2
    ]
    # Rivers too narrow to be mapped as an area.
    thin = unary_union(rivers).intersection(area).difference(water) if rivers else LineString()
    thin = linemerge(thin) if thin.geom_type == "MultiLineString" else thin
    parts = [g for g in getattr(thin, "geoms", [thin]) if g.geom_type == "LineString" and not g.is_empty]
    return {
        "areas": areas,
        "rivers": [encode((y, x) for x, y in g.simplify(SIMPLIFY_DEG).coords) for g in parts if g.length > 0.003],
    }


def _overpass(query: str) -> list[dict[str, Any]]:
    response = requests.post(
        OVERPASS_URL, data={"data": query}, headers={"User-Agent": "city-water-map/1.0"}, timeout=90
    )
    response.raise_for_status()
    body = response.json()
    if body.get("remark"):
        raise ValueError("Overpass returned a partial result.")
    return body["elements"]


def pick_centre(elements: list[dict[str, Any]], lat: float, lng: float) -> list[float] | None:
    """[lat, lng] of the main place: the biggest city, else the nearest town or village."""

    def rank(el: dict[str, Any]) -> tuple[bool, int, float]:
        tags = el.get("tags") or {}
        if tags.get("place") == "city":
            people = "".join(c for c in tags.get("population", "") if c.isdigit())
            return True, int(people or 0), 0.0
        # A town wins over a village that is only a little closer.
        extra = VILLAGE_EXTRA_KM if tags.get("place") == "village" else 0.0
        return False, 0, -haversine_km((el["lat"], el["lon"]), (lat, lng)) - extra

    best = max(elements, key=rank, default=None)
    return [round(best["lat"], 5), round(best["lon"], 5)] if best else None


def fetch_centre(lat: float, lng: float) -> list[float] | None:
    return pick_centre(
        _overpass(f'[out:json][timeout:25];node(around:{CENTRE_REACH_M},{lat},{lng})["place"~"^(city|town|village)$"];out;'),
        lat,
        lng,
    )


def fetch_water(lat: float, lng: float) -> dict[str, Any]:
    bounds = city_box(lat, lng)
    query = (
        f"[out:json][timeout:60][bbox:{','.join(map(str, bounds))}];("
        'way["natural"="coastline"];way["natural"="water"](if:is_closed()&&length()>600);'
        'relation["natural"="water"];way["waterway"="riverbank"];way["waterway"="river"];);out geom;'
    )
    return build_water(_overpass(query), bounds)


def water_near(stored: list[CityWater], lat: float, lng: float) -> CityWater | None:
    near = [(haversine_km((w.lat, w.lng), (lat, lng)), i) for i, w in enumerate(stored)]
    near = [n for n in near if n[0] <= MATCH_KM]
    return stored[min(near)[1]] if near else None


def fetch_missing_water(athlete_id: Any, also: list[LatLng] = [], pause_s: float = 5.0) -> dict[str, int]:
    """Fetch water and the centre for any top city (every year), and the points in ``also``, without them.

    Stops at the first refusal.
    """
    fetched = missing = 0
    with SessionLocal() as db:
        runs, _, _ = load_year_activities(db, athlete_id, 0)
        for lat, lng in [*also, *top_city_centres(runs)]:
            known = water_near(db.query(CityWater).all(), lat, lng)
            if known and "centre" in known.data:
                continue
            missing += 1
            lat, lng = (known.lat, known.lng) if known else (round(lat, 1), round(lng, 1))
            data = dict(known.data) if known else None
            db.rollback()  # don't hold a connection open during the download
            try:
                data = data or fetch_water(lat, lng)
                data["centre"] = fetch_centre(lat, lng)
            except (requests.RequestException, ValueError):
                break
            db.merge(CityWater(lat=lat, lng=lng, data=data, fetched_at=datetime.now(timezone.utc)))
            db.commit()
            fetched += 1
            time.sleep(pause_s)
    return {"fetched": fetched, "missing": missing - fetched}


def start_water_fetch(athlete_id: Any, also: list[LatLng]) -> None:
    """Run fetch_missing_water in the background, at most every RETRY_AFTER_S."""
    global _last_attempt
    with _lock:
        if _last_attempt and time.monotonic() - _last_attempt < RETRY_AFTER_S:
            return
        _last_attempt = time.monotonic()
    threading.Thread(target=fetch_missing_water, args=(athlete_id, also), daemon=True).start()
