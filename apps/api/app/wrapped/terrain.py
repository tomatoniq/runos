"""What a run went through, for showing it in 3D: a trail run's mountains, or a town race's streets and buildings.

Heights: Terrain Tiles on AWS (https://registry.opendata.aws/terrain-tiles/), which here are NASA's SRTM.
Water and names: OpenStreetMap via the public Overpass API, © OpenStreetMap contributors (ODbL).
Each run's surroundings are fetched once and stored. Only a rounded box around the run is ever sent, never the run itself.
"""

from __future__ import annotations

import base64
import logging
import math
import struct
import subprocess
import sys
import threading
import time
import zlib
from collections.abc import Iterator
from datetime import datetime, timezone
from typing import Any
from uuid import UUID

import numpy as np
import requests
from shapely import STRtree
from shapely.geometry import LineString, Point, Polygon, box
from shapely.ops import linemerge
from sqlalchemy.orm import Session

from app.db.models import Activity, Athlete, RunReadings, RunTerrain
from app.db.session import SessionLocal
from app.wrapped.best_race import _client, readings
from app.wrapped.cities import CALLED, CREDITS, along_streets, city_in, sizes, surveyed
from app.wrapped.service import Run, load_year_activities
from app.wrapped.tracks import encode, metres
from app.wrapped.water import _overpass, build_water

TILE_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
TILE = 256
MARGIN = 0.18  # of the course's size, all round
MIN_MARGIN_KM = 1.5
GRID = 420  # squares along the longer side
MAX_TILES = 36
POINTS = 1800
LONG_M = 15_000  # a run in town longer than this keeps twice as many, or it would cut the corners
MIN_KM = 10.0
SMALL_STREAM_KM = 1.2
CLOSE_KM = 7.0  # across the course: up to this every street is drawn, and beyond it only the main roads
MOST_BUILDINGS = 9000
HEART_M = (1700.0, 1250.0)  # the middle of a city, north and south and to either side: every building there is drawn, however low
MOST_IN_HEART = 5000
TALL_IN_HEART = 12  # towers it takes to be one
RETRY_S = 8
BUSY_WAITS_S = (12, 30)
BIG_KM2 = 300.0  # a box larger than this is asked for a layer at a time: a whole New York at once is more than the server has room for
TOWER_M = 60.0
PODIUM_M = 20.0
TALLER_THAN = (0, 4, 8, 15)  # storeys: where there are too many buildings, only the taller ones
HILLY_M = 260.0  # between the lowest and highest ground: more than this is country worth seeing
MIN_3D_KM = 1.0
BUILD_TIMEOUT_S = 420
TOWN_VERSION = 10  # towns kept before this have fewer landmarks, towers and points, and are put together again
BIG_VERSION = 11  # the same for those too far across for every street, which have a city's middle in full
UKRAINIAN_VERSION = 13  # and for those in Ukraine, which are named in Ukrainian
SURVEYED_VERSION = 12  # and for those with a surveyed city in them (see cities.py)
SIZES_M = {335696850: 83.0}  # buildings the map has no height for: Barrack Place, Sydney
MOST_BRIDGES = 260
WIDTHS_M = {0: 14.0, 1: 9.0, 2: 4.0}  # by kind of road
LANDMARKS = [  # drawn by hand (see structures3d.ts), and always named
    ("harbour-bridge", "Sydney Harbour Bridge", -33.85222, 151.21056, 134),
    ("opera-house", "Sydney Opera House", -33.8568, 151.2152, 67),
    ("mcg", "MCG", -37.82, 144.9834, 55),
    ("hamer-hall", None, -37.820134, 144.967981, 19),  # drawn, but the Arts Centre it belongs to has the name
    ("arts-centre", "Arts Centre", -37.82149, 144.96842, 162),
    ("music-bowl", "Sidney Myer Music Bowl", -37.823396, 144.974667, 22),
    ("shrine", "Shrine of Remembrance", -37.83054, 144.973446, 47),
    ("st-patricks", "St Patrick's Cathedral", -37.810092, 144.976416, 105),
]
ON_BRIDGE_M = 22.0  # from its middle, GPS being what it is among tall buildings and steel
TOWN_GRID = 150
TOWN_MARGIN = 0.12
TOWN_MIN_MARGIN_KM = 0.25
STREET_NAMES = 9
ON_STREET_M = 18.0  # from its middle, to be running along it
BEACH_M = 350.0  # from a beach, to be running beside it
LEAST_NAMED_M = 150.0  # run along it, for it to be named
STREAMS = "time,distance,latlng,altitude,heartrate"

_lock = threading.Lock()
_starting = threading.Lock()
_building: set[UUID] = set()
_failed: set[UUID] = set()
log = logging.getLogger(__name__)


def read_png(blob: bytes) -> np.ndarray:
    """An 8-bit RGB or RGBA image, which is all the tiles are."""
    if blob[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("Not a PNG.")
    at, packed, header = 8, b"", None
    while at < len(blob):
        size, kind = struct.unpack(">I4s", blob[at : at + 8])
        body = blob[at + 8 : at + 8 + size]
        if kind == b"IHDR":
            header = struct.unpack(">IIBBBBB", body)
        elif kind == b"IDAT":
            packed += body
        at += size + 12
    if header is None or header[2] != 8 or header[3] not in (2, 6) or header[6]:
        raise ValueError("Unexpected kind of PNG.")
    width, height, channels = header[0], header[1], 3 if header[3] == 2 else 4
    stride = width * channels
    raw = np.frombuffer(zlib.decompress(packed), np.uint8).reshape(height, stride + 1)
    out = np.zeros((height, stride), np.uint8)
    above = np.zeros(stride, np.uint8)
    for y in range(height):
        kind, line = raw[y, 0], raw[y, 1:]
        if kind == 0:
            row = line.copy()
        elif kind == 2:
            row = line + above
        elif kind == 1:
            row = np.cumsum(line.reshape(width, channels), axis=0, dtype=np.uint8).reshape(-1)
        else:  # each byte leans on the one before it, so these go one at a time
            values, up, row_list = line.tolist(), above.tolist(), [0] * stride
            for i in range(stride):
                left = row_list[i - channels] if i >= channels else 0
                if kind == 3:
                    guess = (left + up[i]) >> 1
                else:
                    corner = up[i - channels] if i >= channels else 0
                    p = left + up[i] - corner
                    a, b, c = abs(p - left), abs(p - up[i]), abs(p - corner)
                    guess = left if a <= b and a <= c else up[i] if b <= c else corner
                row_list[i] = (values[i] + guess) & 255
            row = np.array(row_list, np.uint8)
        out[y] = above = row
    return out.reshape(height, width, channels)


def _tile_xy(lat: Any, lng: Any, zoom: int) -> tuple[Any, Any]:
    n = 2.0**zoom
    return (np.asarray(lng) + 180) / 360 * n, (1 - np.arcsinh(np.tan(np.radians(lat))) / math.pi) / 2 * n


def around(points: list[tuple[float, float]], margin: float = MARGIN, least_km: float = MIN_MARGIN_KM, places: int = 2) -> tuple[float, float, float, float]:
    """(south, west, north, east) with room round the course, rounded."""
    lats, lngs = [p[0] for p in points], [p[1] for p in points]
    lat = (min(lats) + max(lats)) / 2
    km = 111.2, 111.2 * math.cos(math.radians(lat))
    tall, wide = (max(lats) - min(lats)) * km[0], (max(lngs) - min(lngs)) * km[1]
    room = max(least_km, margin * max(tall, wide))
    side = max(tall, wide) * 0.8  # an out-and-back shouldn't be a sliver
    dy, dx = max(tall, side) / 2 + room, max(wide, side) / 2 + room
    lng = (min(lngs) + max(lngs)) / 2
    return round(lat - dy / km[0], places), round(lng - dx / km[1], places), round(lat + dy / km[0], places), round(lng + dx / km[1], places)


def heights(bounds: tuple[float, float, float, float], size: int = GRID, blur: int = 1) -> np.ndarray:
    """Metres above the sea on an even grid, north first."""
    south, west, north, east = bounds
    wide, tall = (east - west) * math.cos(math.radians((south + north) / 2)), north - south
    cols, rows = (size, max(2, round(size * tall / wide))) if wide >= tall else (max(2, round(size * wide / tall)), size)
    zoom = 13
    while True:
        (x0, x1), (y1, y0) = _tile_xy(0.0, np.array([west, east]), zoom)[0], _tile_xy(np.array([south, north]), 0.0, zoom)[1]
        tx, ty = range(int(x0), int(x1) + 1), range(int(y0), int(y1) + 1)
        if len(tx) * len(ty) <= MAX_TILES or zoom <= 8:
            break
        zoom -= 1
    mosaic = np.zeros((len(ty) * TILE, len(tx) * TILE), np.float32)
    with requests.Session() as web:
        web.headers["User-Agent"] = "terrain-map/1.0"
        for j, y in enumerate(ty):
            for i, x in enumerate(tx):
                answer = web.get(TILE_URL.format(z=zoom, x=x, y=y), timeout=20)
                answer.raise_for_status()
                rgb = read_png(answer.content).astype(np.float32)
                mosaic[j * TILE : (j + 1) * TILE, i * TILE : (i + 1) * TILE] = rgb[..., 0] * 256 + rgb[..., 1] + rgb[..., 2] / 256 - 32768
    # Satellite heights are speckled, which shows as frayed contours: a small blur first.
    for axis in (0, 1) * blur:
        mosaic = (np.roll(mosaic, 1, axis) + 2 * mosaic + np.roll(mosaic, -1, axis)) / 4
    px = (_tile_xy(0.0, np.linspace(west, east, cols), zoom)[0] - tx[0]) * TILE - 0.5
    py = (_tile_xy(np.linspace(north, south, rows), 0.0, zoom)[1] - ty[0]) * TILE - 0.5
    px, py = np.clip(px, 0, mosaic.shape[1] - 1.001), np.clip(py, 0, mosaic.shape[0] - 1.001)
    ix, iy = px.astype(int), py.astype(int)
    fx, fy = (px - ix)[None, :], (py - iy)[:, None]
    top = mosaic[np.ix_(iy, ix)] * (1 - fx) + mosaic[np.ix_(iy, ix + 1)] * fx
    low = mosaic[np.ix_(iy + 1, ix)] * (1 - fx) + mosaic[np.ix_(iy + 1, ix + 1)] * fx
    return top * (1 - fy) + low * fy


UKRAINE = (44.2, 22.1, 52.5, 40.3)  # and some of its neighbours, whose names are told apart by their letters


def _in_ukraine(bounds: tuple[float, float, float, float]) -> bool:
    south, west, north, east = bounds
    return UKRAINE[0] < (south + north) / 2 < UKRAINE[2] and UKRAINE[1] < (west + east) / 2 < UKRAINE[3]


def _name(tags: dict[str, str], in_ukraine: bool = False) -> str:
    """In English where there's a name for it. In Ukraine, in Ukrainian."""
    if in_ukraine and any("\u0400" <= letter <= "\u04ff" for letter in tags["name"]):
        return tags.get("name:uk") or tags["name"]
    return tags.get("name:en") or tags.get("int_name") or tags["name"]


def surroundings(bounds: tuple[float, float, float, float]) -> dict[str, Any]:
    """Rivers, streams, lakes, peaks and villages in the box."""
    south, west, north, east = bounds
    where = f"({south},{west},{north},{east})"
    found = _overpass(
        "[out:json][timeout:80];("
        f'way["waterway"~"^(river|stream)$"]{where};'
        f'way["natural"="water"]{where};relation["natural"="water"]{where};'
        f'node["natural"="peak"]["name"]{where};node["place"~"^(town|village|hamlet)$"]["name"]{where};'
        ");out geom;"
    )
    area = box(west, south, east, north)
    streams = []
    names: list[dict[str, Any]] = []
    for el in found:
        tags = el.get("tags") or {}
        if el["type"] == "node":
            height = "".join(c for c in tags.get("ele", "") if c.isdigit() or c == ".")
            names.append({"name": _name(tags, _in_ukraine(bounds)), "lat": round(el["lat"], 5), "lng": round(el["lon"], 5), "ele": round(float(height)) if height else None, "kind": "peak" if tags.get("natural") == "peak" else "place"})
        elif tags.get("waterway") == "stream":
            points = [(p["lon"], p["lat"]) for p in el.get("geometry") or [] if p]
            if len(points) < 2:
                continue
            km = sum(metres((a[1], a[0]), (b[1], b[0])) for a, b in zip(points, points[1:])) / 1000
            if km < SMALL_STREAM_KM and not tags.get("name"):
                continue
            cut = LineString(points).simplify(0.00012).intersection(area)
            streams += [encode((y, x) for x, y in g.coords) for g in getattr(cut, "geoms", [cut]) if isinstance(g, LineString) and not g.is_empty]
    water = build_water([el for el in found if el["type"] != "node" and (el.get("tags") or {}).get("waterway") != "stream"], bounds)
    # Tarns and dams are landmarks up here, though too small for a city's map.
    ponds = []
    for el in found:
        points = [(p["lon"], p["lat"]) for p in el.get("geometry") or [] if p] if el["type"] == "way" and (el.get("tags") or {}).get("natural") == "water" else []
        if len(points) > 3 and points[0] == points[-1] and Polygon(points).area * 111.2**2 * 0.8 < 0.03:
            ponds.append([encode((y, x) for x, y in points)])
    return {"areas": water["areas"] + ponds, "rivers": water["rivers"], "streams": streams, "names": names}


ROADS = {
    **dict.fromkeys(("motorway", "trunk", "primary", "secondary", "tertiary"), 0),
    **dict.fromkeys(("residential", "unclassified", "living_street", "pedestrian", "road"), 1),
    **dict.fromkeys(("service", "footway", "cycleway", "path", "track", "steps"), 2),
}
STOREY_M = 3.0


def _storeys(tags: dict[str, str], area_m2: float) -> float:
    """A building's height in metres: as mapped, or a fair guess for its kind and size."""
    for key, scale in (("height", 1.0), ("building:levels", STOREY_M)):
        text = tags.get(key, "").replace("m", "").strip()
        try:
            if 0 < float(text) < 400:
                return float(text) * scale + (1.0 if scale > 1 else 0.0)
        except ValueError:
            pass
    kind = tags.get("building")
    if kind in ("garage", "garages", "shed", "hut", "kiosk", "roof") or area_m2 < 40:
        return 3.0
    if kind in ("apartments", "dormitory", "hotel"):
        return 16.0
    return 9.0 if area_m2 > 600 else 6.0


def _patiently(query: str) -> list[dict[str, Any]]:
    """Asks the open map, and when it says it's busy, waits and asks again. It's free and shared, so that's fair."""
    for wait in BUSY_WAITS_S:
        try:
            return _overpass(query)
        except requests.HTTPError as exc:
            if exc.response is None or exc.response.status_code not in (429, 502, 503, 504):
                raise
            time.sleep(wait)
    return _overpass(query)


def _elements(layers: list[str], big: bool) -> Iterator[dict[str, Any]]:
    """What's in these layers of the map: from one request, or for a big place one each, so that only one is held at a time."""
    had: set[tuple[str, int]] = set()  # a bridge on a main road is in two of them
    for query in [layer for layer in layers if layer] if big else ["".join(layers)]:
        ask = f"[out:json][timeout:80];({query});out geom;"
        try:
            found = _patiently(ask)
        except (requests.RequestException, ValueError):
            if not big:
                raise
            time.sleep(RETRY_S)  # with several to get, one being refused shouldn't lose the rest
            found = _patiently(ask)
        found.reverse()
        while found:
            el = found.pop()  # let go of as it's used
            if big:
                if (el["type"], el["id"]) in had:
                    continue
                had.add((el["type"], el["id"]))
            yield el


def _metres(text: str | None) -> float:
    try:
        return max(0.0, float((text or "0").replace("m", "").strip()))
    except ValueError:
        return 0.0


def _standing(made: list[tuple[Polygon, float, float, bool]]) -> list[list[Any]]:
    """Each building as [outline, height] or [outline, height, how high up it starts], from (outline, height, start, is it only a part).

    A tower mapped in parts is those parts: the outline round them all is its podium, though it has the tower's height.
    """
    parts = [m for m in made if m[3] and not m[2]]
    tree = STRtree([m[0].representative_point() for m in parts]) if parts else None
    out = []
    for outline, height, start, part in sorted(made, key=lambda m: -m[1])[:MOST_BUILDINGS]:
        if tree is not None and not part and height >= TOWER_M and len(tree.query(outline, predicate="contains")):
            height = PODIUM_M
        if height > start:
            out.append([encode((y, x) for x, y in outline.exterior.coords), height, *([start] if start else [])])
    return out


def _heart(made: list[tuple[Polygon, float, float, bool]], kx: float) -> tuple[float, float, float, float] | None:
    """The box round where the towers stand closest together: a city's middle, if this is one."""
    tall = sorted(((m[1], m[0].centroid) for m in made if m[1] >= TOWER_M), key=lambda t: -t[0])
    if len(tall) < TALL_IN_HEART:
        return None
    def round_it(at: Point) -> float:  # noqa: E306
        return sum((h / 100) ** 2 * math.exp(-(((c.x - at.x) * kx) ** 2 + (c.y - at.y) ** 2) * (111_195 / 900) ** 2) for h, c in tall)
    middle = max((c for _, c in tall[:80]), key=round_it)
    up, across = HEART_M[0] / 111_195, HEART_M[1] / 111_195 / kx
    return middle.y - up, middle.x - across, middle.y + up, middle.x + across


def run_along(points: list[list[float | None]], streets: dict[str, list[LineString]], kx: float) -> dict[str, tuple[float, Point]]:
    """How far the run went along each street (metres), and the middle of its longest stretch there.

    At each point it's on one street at most: the nearest that goes the way the runner is going. One that only passes over, under
    or near it isn't one it ran on.
    """
    metre = 1 / 111_195
    whole = [(part, name) for name, parts in streets.items() for part in parts if part.length > 5 * metre]
    if not whole or len(points) < 3:
        return {}
    tree = STRtree([part for part, _ in whole])
    at = [Point(p[1] * kx, p[0]) for p in points]
    on: list[str | None] = []
    for i, here in enumerate(at):
        a, b = at[max(0, i - 2)], at[min(len(at) - 1, i + 2)]
        way = math.atan2(b.y - a.y, b.x - a.x)
        best, least = None, ON_STREET_M * metre
        for j in tree.query(here.buffer(least)):
            line, name = whole[int(j)]
            away = line.distance(here)
            if away > least:
                continue
            s = line.project(here)
            c, d = line.interpolate(max(0, s - 10 * metre)), line.interpolate(min(line.length, s + 10 * metre))
            turn = abs((math.atan2(d.y - c.y, d.x - c.x) - way + math.pi / 2) % math.pi - math.pi / 2)
            if turn < math.radians(30):
                best, least = name, away
        on.append(best)
    step = points[1][2] - points[0][2]
    out: dict[str, tuple[float, Point]] = {}
    longest: dict[str, int] = {}
    i = 0
    while i < len(on):
        j = i
        while j + 1 < len(on) and on[j + 1] == on[i]:
            j += 1
        name = on[i]
        if name is not None:
            far, spot = out.get(name, (0.0, at[i]))
            if j - i + 1 > longest.get(name, 0):
                longest[name], spot = j - i + 1, at[(i + j) // 2]
            out[name] = (far + (j - i + 1) * step, spot)
        i = j + 1
    return out


def beside_the_run(beaches: list[dict[str, Any]], points: list[list[float | None]], in_ukraine: bool) -> list[dict[str, Any]]:
    """The beaches it went along, each named once, at the point of the sand nearest the run."""
    out: dict[str, tuple[float, float, float]] = {}
    for el in beaches:
        name = _name(el["tags"], in_ukraine)
        parts = [el.get("geometry") or []] if el["type"] == "way" else [m.get("geometry") or [] for m in el.get("members", [])] if el["type"] == "relation" else [[el]]
        sand = [(p["lat"], p["lon"]) for part in parts for p in part if p][::3]
        for lat, lng in sand:
            away = min((metres((lat, lng), (p[0], p[1])) for p in points[::8]), default=math.inf)
            if away < min(BEACH_M, out.get(name, (math.inf,))[0]):
                out[name] = (away, lat, lng)
    return [{"name": name, "lat": round(lat, 5), "lng": round(lng, 5), "ele": None, "kind": "beach"} for name, (_, lat, lng) in out.items()]


def _building_filter(where: str, most: int = MOST_BUILDINGS) -> str | None:
    """Which buildings to ask for: all of them, or in a city only those tall enough to stand out. None if still too many."""
    counted = [e for e in _patiently("[out:json][timeout:60];" + "".join(f'way["building"]{_taller(n)}{where};out count;' for n in TALLER_THAN)) if e["type"] == "count"]
    return next((_taller(n) for n, c in zip(TALLER_THAN, counted) if int(c["tags"]["total"]) <= most), None)


def _taller(storeys: int) -> str:
    if not storeys:
        return ""
    ones = f"[{storeys}-9]" if storeys < 10 else f"1[{storeys - 10}-9]"
    more = "[1-9][0-9]+" if storeys < 10 else "[2-9][0-9]|1[0-9][0-9]"
    return f'["building:levels"~"^({ones}|{more})$"]'


def bridges(spans: dict[tuple[Any, ...], list[LineString]], shapes: dict[tuple[Any, ...], str], points: list[list[float | None]], kx: float, close: bool) -> dict[str, Any]:
    """Each bridge whole ([line, width in metres, how it's built]), and which stretches of the run went over which.

    ``over`` is [first point, last point, bridge]. The map has a bridge in pieces, one for each change of lane.
    """
    metre = 1 / 111_195
    whole: list[tuple[LineString, float, str, str]] = []
    for key, parts in spans.items():
        joined = linemerge(parts) if len(parts) > 1 else parts[0]
        for g in getattr(joined, "geoms", [joined]):
            if g.length > 12 * metre:
                whole.append((g, WIDTHS_M[key[0]], shapes.get(key, ""), key[1]))
    tree = STRtree([w[0] for w in whole]) if whole else None
    at = [Point(p[1] * kx, p[0]) for p in points]
    # For each point, the nearest bridge that runs the way the runner is going. One that crosses it is overhead or underfoot.
    on: list[int | None] = []
    for i, here in enumerate(at):
        a, b = at[max(0, i - 1)], at[min(len(at) - 1, i + 1)]
        way = math.atan2(b.y - a.y, b.x - a.x)
        best, least = None, ON_BRIDGE_M * metre
        for j in tree.query(here.buffer(least)) if tree is not None else []:
            line = whole[int(j)][0]
            away = line.distance(here)
            if away > least:
                continue
            s = line.project(here)
            c, d = line.interpolate(max(0, s - 8 * metre)), line.interpolate(min(line.length, s + 8 * metre))
            turn = abs((math.atan2(d.y - c.y, d.x - c.x) - way + math.pi / 2) % math.pi - math.pi / 2)
            if turn < math.radians(35):
                best, least = int(j), away
        on.append(best)
    over: list[list[int]] = []
    i = 0
    while i < len(on):
        j = i
        while j + 1 < len(on) and on[j + 1] == on[i]:
            j += 1
        if on[i] is not None:
            # Beside one for most of its length is on it. A few points at its end are somebody passing by.
            line = whole[on[i]][0]
            went = abs(line.project(at[j]) - line.project(at[i])) + (points[1][2] - points[0][2]) * metre
            if went > min(0.45 * line.length, 150 * metre):
                over.append([i, j, on[i]])
        i = j + 1
    used = {o[2] for o in over}
    least_m = 18 if close else 110
    order = sorted((k for k in range(len(whole)) if k in used or whole[k][0].length > least_m * metre), key=lambda k: (k not in used, -whole[k][0].length))[:MOST_BRIDGES]
    place = {k: n for n, k in enumerate(order)}
    names = {whole[k][3]: whole[k][0].interpolate(0.5, normalized=True) for k in used if whole[k][3] and whole[k][0].length > 60 * metre}
    return {
        "bridges": [[encode((y, x / kx) for x, y in whole[k][0].simplify(2 * metre).coords), whole[k][1], whole[k][2]] for k in order],
        "over": [[i, j, place[k]] for i, j, k in over if k in place],
        "names": list(names.items()),
    }


def town(bounds: tuple[float, float, float, float], points: list[list[float | None]], close: bool = True) -> dict[str, Any]:
    """Streets, buildings, water and names in the box."""
    south, west, north, east = bounds
    where = f"({south},{west},{north},{east})"
    which = _building_filter(where)
    buildings_too = f'way["building"]{which}{where};' + (f'relation["building"]{which}{where};' if close else "") if which is not None else ""
    towers = ""
    if which is not None and not close:
        # The tallest are often mapped in parts, or with a height and no count of floors.
        towers = f'way["building"]["height"~"^[1-9][0-9][0-9]"]{where};way["building:part"]["height"~"^([6-9][0-9]|[1-9][0-9][0-9])"]{where};'
    streets = [""] if close else [f'~"^({kinds})$"' for kinds in ("motorway|trunk|primary", "secondary", "tertiary")]
    layers = [
        buildings_too,
        towers,
        *(f'way["highway"{kinds}]{where};' for kinds in streets),
        f'way["highway"]["bridge"]["bridge"!="no"]{where};way["railway"~"^(rail|light_rail|subway)$"]["bridge"]["bridge"!="no"]{where};'
        f'way["railway"="rail"]{where};',
        f'way["waterway"="river"]{where};way["natural"="water"]{where};relation["natural"="water"]{where};way["natural"="coastline"]{where};'
        f'nwr["natural"="beach"]["name"]{where};',
    ]
    big = (north - south) * (east - west) * math.cos(math.radians(south)) * 111.195**2 > BIG_KM2
    wet: list[dict[str, Any]] = []
    area = box(west, south, east, north)
    kx = math.cos(math.radians((south + north) / 2))
    roads: list[list[Any]] = []
    rails: list[str] = []
    made: list[tuple[Polygon, float, float, bool]] = []
    names: list[dict[str, Any]] = []
    beaches: list[dict[str, Any]] = []
    streets: dict[str, list[LineString]] = {}
    ways: dict[str, list[LineString]] = {}  # every one with a name, as it's written on the map, which is how bridges have them
    spans: dict[tuple[Any, ...], list[LineString]] = {}
    shapes: dict[tuple[Any, ...], str] = {}
    had: set[tuple[str, int]] = set()
    city, local = city_in(bounds), _in_ukraine(bounds)
    guesses = sizes(city) if city else {}

    def stand(el: dict[str, Any]) -> None:
        """Keeps a building, or a part of one."""
        if (el["type"], el["id"]) in had:
            return
        had.add((el["type"], el["id"]))
        tags = el["tags"]
        part = not tags.get("building")
        if part and not (tags.get("height") or tags.get("building:levels")):
            return
        rings = [el.get("geometry") or []] if el["type"] == "way" else [m.get("geometry") or [] for m in el.get("members", []) if m.get("role") == "outer"]
        for ring in ([(p["lon"], p["lat"]) for p in ring if p] for ring in rings):
            if len(ring) < 4 or ring[0] != ring[-1]:
                continue
            shape = Polygon(ring)
            m2 = shape.area * kx * 111_195**2
            if m2 < 20 or not shape.is_valid:
                continue
            outline = shape.simplify(0.000006)
            if isinstance(outline, Polygon) and len(outline.exterior.coords) >= 4:
                start = (_metres(tags.get("min_height")) or _metres(tags.get("building:min_level")) * STOREY_M) if part else 0.0
                known = SIZES_M.get(el["id"]) or (None if tags.get("height") or tags.get("building:levels") else guesses.get(str(el["id"])))
                made.append((outline, known or round(_storeys(tags, m2), 1), start, part))

    for el in _elements(layers, big):
        tags = el.get("tags") or {}
        if tags.get("natural") in ("water", "coastline") or tags.get("waterway"):
            wet.append(el)
        if tags.get("natural") == "beach":
            beaches.append(el)
            continue
        if el["type"] == "node":
            continue
        line = [(p["lon"], p["lat"]) for p in el.get("geometry") or [] if p]
        if tags.get("building") or tags.get("building:part"):
            stand(el)
        elif len(line) > 1 and (tags.get("highway") in ROADS or tags.get("railway")):
            if tags.get("bridge", "no") != "no":
                kind = ROADS.get(tags.get("highway", ""), 0)
                key = (kind, tags.get("name") or tags.get("bridge:name") or "")
                spans.setdefault(key, []).append(LineString([(x * kx, y) for x, y in line]))
                if tags.get("bridge:structure"):
                    shapes[key] = tags["bridge:structure"]
            if not close and ROADS.get(tags.get("highway", ""), 0) == 2:
                continue  # it was only asked for as a bridge
            cut = LineString(line).intersection(area)
            for g in getattr(cut, "geoms", [cut]):
                if not isinstance(g, LineString) or g.is_empty:
                    continue
                text = encode((y, x) for x, y in g.simplify(0.000008).coords)
                if tags.get("railway"):
                    rails.append(text)
                else:
                    roads.append([ROADS[tags["highway"]], text])
                    if tags.get("tunnel", "no") == "no":
                        flat = LineString([(x * kx, y) for x, y in g.coords])
                        if tags.get("name") and ROADS[tags["highway"]] < 2:
                            shown = _name(tags, local)
                            streets.setdefault(CALLED.get(city or "", {}).get(shown, shown), []).append(flat)
                        written = tags.get("name") or tags.get("bridge:name")
                        if written:
                            ways.setdefault(written, []).append(flat)
    if city and not close and along_streets(city):
        for el in _elements([along_streets(city)], False):
            stand(el)
    heart = _heart(made, kx) if not close and city is None else None
    if heart:
        there = "(" + ",".join(f"{v:.5f}" for v in (max(south, heart[0]), max(west, heart[1]), min(north, heart[2]), min(east, heart[3]))) + ")"
        lower = _building_filter(there, MOST_IN_HEART)
        if lower is not None:
            for el in _elements([f'way["building"]{lower}{there};relation["building"]{lower}{there};way["building:part"]{there};'], False):
                stand(el)
    # Name the streets it goes along, the longest first, each on the run.
    went = run_along(points, streets, kx)
    for name, (far, spot) in sorted(went.items(), key=lambda s: -s[1][0])[:STREET_NAMES]:
        if far < min(LEAST_NAMED_M, 0.05 * (points[-1][2] or 0)):
            break
        names.append({"name": name, "lat": round(spot.y, 6), "lng": round(spot.x / kx, 6), "ele": None, "kind": "street"})
    landmarks = [mark for mark in LANDMARKS if south < mark[2] < north and west < mark[3] < east]
    crossings = bridges(spans, shapes, points, kx, close)
    for _, name, lat, lng, tall in reversed([mark for mark in landmarks if mark[1]]):
        names.insert(0, {"name": name, "lat": lat, "lng": lng, "ele": None, "kind": "landmark", "tall": tall})
    crossed = run_along(points, ways, kx)
    for name, spot in crossings.pop("names"):
        if name not in crossed or any(n["name"] == name for n in names):
            continue  # beside it, or named already
        if landmarks and metres((spot.y, spot.x / kx), (LANDMARKS[0][2], LANDMARKS[0][3])) < 900:
            continue  # the roads over it have names of their own
        names.append({"name": name, "lat": round(spot.y, 6), "lng": round(spot.x / kx, 6), "ele": None, "kind": "bridge"})
    names += beside_the_run(beaches, points, local)
    water = build_water(wet, bounds)
    made, survey = surveyed(bounds, made)
    return {"areas": water["areas"], "rivers": water["rivers"], "streams": [], "names": names, "roads": roads, "rails": rails, "buildings": _standing(made) + survey, "landmarks": [mark[0] for mark in landmarks], **({"survey": CREDITS[city]} if survey else {}), **crossings}


def course(streams: dict[str, list], gain_m: float | None, trail: bool = True) -> list[list[float | None]]:
    """[lat, lng, metres, seconds, height, heart rate, climbed] evenly along the run, by distance."""
    rows = [
        (d, t, p, a, h)
        for d, t, p, a, h in zip(
            streams.get("distance") or [],
            streams.get("time") or [],
            streams.get("latlng") or [],
            streams.get("altitude") or [None] * len(streams.get("time") or []),
            streams.get("heartrate") or [None] * len(streams.get("time") or []),
        )
        if d is not None and t is not None and p and None not in p
    ]
    if len(rows) < 50 or rows[-1][0] - rows[0][0] < 1000:
        return []
    at = np.array([r[0] for r in rows], float) - rows[0][0]
    clock = np.array([r[1] for r in rows], float) - rows[0][1]
    even = np.linspace(0, at[-1], min(POINTS if trail or at[-1] < LONG_M else 2 * POINTS, len(rows)))

    def along(values: list[Any]) -> np.ndarray | None:
        known = [(i, v) for i, v in enumerate(values) if v is not None]
        if len(known) < len(values) / 2:
            return None
        filled = np.interp(np.arange(len(values)), [i for i, _ in known], [v for _, v in known])
        # The middle of what was recorded round each point, not whichever second fell on it.
        sums = np.concatenate([[0.0], np.cumsum(filled)])
        half = (even[1] - even[0]) / 2
        lo, hi = np.searchsorted(at, even - half), np.searchsorted(at, even + half, side="right")
        hi = np.maximum(hi, lo + 1).clip(max=len(filled))
        lo = np.minimum(lo, hi - 1)
        return (sums[hi] - sums[lo]) / (hi - lo)

    lats, lngs = np.interp(even, at, [r[2][0] for r in rows]), np.interp(even, at, [r[2][1] for r in rows])
    seconds = np.interp(even, at, clock)
    seconds[-1] = clock[-1]
    high, beats = along([r[3] for r in rows]), along([r[4] for r in rows])
    climbed = np.zeros(len(even))
    if high is not None:
        climbed = np.concatenate([[0.0], np.cumsum(np.maximum(0, np.diff(high)))])
        if gain_m and climbed[-1] > 0:
            climbed *= gain_m / climbed[-1]  # so that it ends on the figure shown everywhere else
    return [
        [round(float(lats[i]), 6), round(float(lngs[i]), 6), round(float(even[i])), round(float(seconds[i])), round(float(high[i]), 1) if high is not None else None, round(float(beats[i])) if beats is not None else None, round(float(climbed[i]))]
        for i in range(len(even))
    ]


def biggest_trail_run(runs: list[Run], year: int) -> str | None:
    """The year's longest trail run, if it's long enough to be worth a landscape."""
    trails = [r for r in runs if r.type == "TrailRun" and r.local.year == year and r.km >= MIN_KM]
    return max(trails, key=lambda r: r.km).id if trails else None


def _across_km(points: list[list[float | None]]) -> float:
    lats, lngs = [p[0] for p in points], [p[1] for p in points]
    return max(max(lats) - min(lats), (max(lngs) - min(lngs)) * math.cos(math.radians(lats[0]))) * 111.2


def build_scene(points: list[list[float | None]], trail: bool) -> dict[str, Any]:
    """Everything round the course: mountains for a trail run or a hilly one, and otherwise streets. Empty without a course."""
    if not points:
        return {}
    track = [(p[0], p[1]) for p in points]
    close = _across_km(points) <= CLOSE_KM
    if not trail:
        bounds = around(track, TOWN_MARGIN, TOWN_MIN_MARGIN_KM, 3 if close else 2)
        # From space, a town's roofs and trees look like bumps in the ground: only the lie of the land is kept.
        grid = heights(bounds, TOWN_GRID, 14 if close else 5)
        trail = float(grid.max() - grid.min()) > HILLY_M
        if not trail:
            more = town(bounds, points, close)
    if trail:
        bounds = around(track)
        grid, more = heights(bounds), surroundings(bounds)
    low = float(grid.min())
    # Decimetres above the lowest point: finer than the data, in two bytes.
    packed = np.clip((grid - low) * 10, 0, 65535).astype("<u2")
    return {
        "kind": "trail" if trail else "town",
        "version": _version(bounds, points),
        "bounds": bounds,
        "cols": packed.shape[1],
        "rows": packed.shape[0],
        "low": round(low, 1),
        "heights": base64.b64encode(packed.tobytes()).decode(),
        "points": points,
        **more,
    }


def _version(bounds: tuple[float, float, float, float], points: list[list[float | None]]) -> int:
    if city_in(bounds):
        return SURVEYED_VERSION
    if _in_ukraine(bounds):
        return UKRAINIAN_VERSION
    return BIG_VERSION if _across_km(points) > CLOSE_KM else TOWN_VERSION


def _out_of_date(data: dict[str, Any]) -> bool:
    return data.get("kind") == "town" and data.get("version", 1) < _version(data["bounds"], data["points"])


def _build(athlete_id: Any, activity_id: UUID, trail: bool) -> None:
    """Puts one together and keeps it."""
    with SessionLocal() as db:
        stored = db.get(RunTerrain, activity_id)
        if stored is not None and not _out_of_date(stored.data):
            return
        client, activity = _client(db, athlete_id), db.get(Activity, activity_id)
        if activity is None or client is None and db.get(RunReadings, activity_id) is None:
            raise ValueError("Nothing to build from.")
        points = stored.data["points"] if stored is not None else []
        if not points or points[-1][2] >= LONG_M and len(points) <= POINTS:
            points = course(readings(db, client, activity, STREAMS), activity.elevation_gain_meters, trail)
        db.merge(RunTerrain(activity_id=activity_id, data=build_scene(points, trail), fetched_at=datetime.now(timezone.utc)))
        db.commit()


def _start(athlete_id: Any, activity_id: UUID, trail: bool) -> None:
    def work() -> None:
        try:
            # In a process of its own: a city's streets take a lot of memory for a moment, which the server shouldn't keep.
            with _lock:  # one at a time, so as not to lean on the free services it's made from
                subprocess.run([sys.executable, "-m", "app.wrapped.terrain", str(athlete_id), str(activity_id), "trail" if trail else "run"], check=True, timeout=BUILD_TIMEOUT_S)
            _failed.discard(activity_id)
        except Exception:  # whichever service it was, it's tried again when next asked for
            log.exception("Couldn't build a 3D scene")
            _failed.add(activity_id)
        finally:
            _building.discard(activity_id)

    with _starting:
        if activity_id in _building:
            return
        _building.add(activity_id)
    threading.Thread(target=work, daemon=True).start()


def load_scene(db: Session, athlete: Athlete, activity_id: UUID) -> dict[str, Any] | None:
    """A run's surroundings and course. They take a while to put together, so the first time they're asked for that's
    set going and the answer is {"building": True}. None if there's nothing to show. Raises if it was tried and failed."""
    runs, _, _ = load_year_activities(db, athlete.id, datetime.now(timezone.utc).year)
    run = next((r for r in runs if r.id == str(activity_id) and r.type in ("Run", "TrailRun") and r.km >= MIN_3D_KM), None)
    if run is None:
        return None
    stored = db.get(RunTerrain, activity_id)
    if stored is None or _out_of_date(stored.data):
        if activity_id in _failed:
            _failed.discard(activity_id)
            raise ValueError("It couldn't be built.")
        _start(athlete.id, activity_id, run.type == "TrailRun")
        return {"building": True}
    return {"id": run.id, "km": run.km, **stored.data} if stored.data else None


def shared_scene(db: Session, athlete_id: Any, activity_id: UUID, year: int) -> dict[str, Any] | None:
    """The same for a shared link: only that year's races, and only what's already stored. Anywhere else someone runs, a map
    with its streets named says more about where they live than a line does."""
    runs, _, _ = load_year_activities(db, athlete_id, datetime.now(timezone.utc).year)
    run = next((r for r in runs if r.id == str(activity_id) and r.is_race and r.local.year == year and r.km >= MIN_3D_KM), None)
    stored = db.get(RunTerrain, activity_id) if run else None
    return {"id": run.id, "km": run.km, **stored.data} if run and stored and stored.data else None


def scene_without_heart_rate(scene: dict[str, Any]) -> dict[str, Any]:
    return {**scene, "points": [[*p[:5], None, *p[6:]] for p in scene["points"]]}


if __name__ == "__main__":
    # If memory runs out, it's this that should go, not the server beside it.
    with open("/proc/self/oom_score_adj", "w") as score:
        score.write("900")
    _build(UUID(sys.argv[1]), UUID(sys.argv[2]), sys.argv[3] == "trail")
