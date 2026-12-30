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
import zlib
from datetime import datetime, timezone
from typing import Any
from uuid import UUID

import numpy as np
import requests
from shapely.geometry import LineString, Polygon, box
from sqlalchemy.orm import Session

from app.db.models import Activity, Athlete, RunTerrain
from app.db.session import SessionLocal
from app.wrapped.best_race import _client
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
MIN_KM = 10.0
SMALL_STREAM_KM = 1.2
CLOSE_KM = 7.0  # across the course: up to this every street is drawn, and beyond it only the main roads
MOST_BUILDINGS = 9000
TALLER_THAN = (0, 4, 8, 15)  # storeys: where there are too many buildings, only the taller ones
HILLY_M = 260.0  # between the lowest and highest ground: more than this is country worth seeing
MIN_3D_KM = 1.0
BUILD_TIMEOUT_S = 240
TOWN_GRID = 150
TOWN_MARGIN = 0.12
TOWN_MIN_MARGIN_KM = 0.25
STREET_NAMES = 9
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


def _name(tags: dict[str, str]) -> str:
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
            names.append({"name": _name(tags), "lat": round(el["lat"], 5), "lng": round(el["lon"], 5), "ele": round(float(height)) if height else None, "kind": "peak" if tags.get("natural") == "peak" else "place"})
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


def _building_filter(where: str) -> str | None:
    """Which buildings to ask for: all of them, or in a city only those tall enough to stand out. None if still too many."""
    counted = [e for e in _overpass("[out:json][timeout:60];" + "".join(f'way["building"]{_taller(n)}{where};out count;' for n in TALLER_THAN)) if e["type"] == "count"]
    return next((_taller(n) for n, c in zip(TALLER_THAN, counted) if int(c["tags"]["total"]) <= MOST_BUILDINGS), None)


def _taller(storeys: int) -> str:
    if not storeys:
        return ""
    ones = f"[{storeys}-9]" if storeys < 10 else f"1[{storeys - 10}-9]"
    more = "[1-9][0-9]+" if storeys < 10 else "[2-9][0-9]|1[0-9][0-9]"
    return f'["building:levels"~"^({ones}|{more})$"]'


def town(bounds: tuple[float, float, float, float], points: list[list[float | None]], close: bool = True) -> dict[str, Any]:
    """Streets, buildings, water and names in the box."""
    south, west, north, east = bounds
    where = f"({south},{west},{north},{east})"
    which = _building_filter(where)
    buildings_too = f'way["building"]{which}{where};' + (f'relation["building"]{which}{where};' if close else "") if which is not None else ""
    streets_too = "" if close else '~"^(motorway|trunk|primary|secondary|tertiary)$"'
    found = _overpass(
        "[out:json][timeout:80];("
        f'{buildings_too}way["highway"{streets_too}]{where};'
        f'way["railway"="rail"]{where};way["waterway"="river"]{where};'
        f'way["natural"="water"]{where};relation["natural"="water"]{where};'
        f'node["place"~"^({"quarter|neighbourhood|suburb|square|village|hamlet" if close else "town|suburb|village"})$"]["name"]{where};'
        ");out geom;"
    )
    area = box(west, south, east, north)
    kx = math.cos(math.radians((south + north) / 2))
    line_run = LineString([(p[1] * kx, p[0]) for p in points])
    roads: list[list[Any]] = []
    rails: list[str] = []
    buildings: list[list[Any]] = []
    names: list[dict[str, Any]] = []
    streets: dict[str, list[LineString]] = {}
    for el in found:
        tags = el.get("tags") or {}
        if el["type"] == "node":
            names.append({"name": _name(tags), "lat": round(el["lat"], 5), "lng": round(el["lon"], 5), "ele": None, "kind": "place"})
            continue
        line = [(p["lon"], p["lat"]) for p in el.get("geometry") or [] if p]
        if tags.get("building"):
            rings = [line] if el["type"] == "way" else [[(p["lon"], p["lat"]) for p in m.get("geometry") or [] if p] for m in el.get("members", []) if m.get("role") == "outer"]
            for ring in rings:
                if len(ring) < 4 or ring[0] != ring[-1]:
                    continue
                shape = Polygon(ring)
                m2 = shape.area * kx * 111_195**2
                if m2 < 20 or not shape.is_valid:
                    continue
                outline = shape.simplify(0.000006)
                if isinstance(outline, Polygon) and len(outline.exterior.coords) >= 4:
                    buildings.append([encode((y, x) for x, y in outline.exterior.coords), round(_storeys(tags, m2), 1)])
        elif len(line) > 1 and (tags.get("highway") in ROADS or tags.get("railway")):
            cut = LineString(line).intersection(area)
            for g in getattr(cut, "geoms", [cut]):
                if not isinstance(g, LineString) or g.is_empty:
                    continue
                text = encode((y, x) for x, y in g.simplify(0.000008).coords)
                if tags.get("railway"):
                    rails.append(text)
                else:
                    roads.append([ROADS[tags["highway"]], text])
                    if tags.get("name") and ROADS[tags["highway"]] < 2:
                        streets.setdefault(_name(tags), []).append(LineString([(x * kx, y) for x, y in g.coords]))
    # Name the streets the run goes down the most, each beside the run.
    beside = line_run.buffer(25 / 111_195)
    along = sorted(((sum(part.intersection(beside).length for part in parts), name) for name, parts in streets.items()), reverse=True)
    for length, name in along[:STREET_NAMES]:
        if length * 111_195 < 60:
            break
        best = max((part.intersection(beside) for part in streets[name]), key=lambda g: g.length)
        best = max(getattr(best, "geoms", [best]), key=lambda g: g.length)
        spot = best.interpolate(0.5, normalized=True)
        names.append({"name": name, "lat": round(spot.y, 6), "lng": round(spot.x / kx, 6), "ele": None, "kind": "street"})
    water = build_water([el for el in found if (el.get("tags") or {}).get("natural") == "water" or (el.get("tags") or {}).get("waterway")], bounds)
    return {"areas": water["areas"], "rivers": water["rivers"], "streams": [], "names": names, "roads": roads, "rails": rails, "buildings": buildings}


def course(streams: dict[str, list], gain_m: float | None) -> list[list[float | None]]:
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
    even = np.linspace(0, at[-1], min(POINTS, len(rows)))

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
        "bounds": bounds,
        "cols": packed.shape[1],
        "rows": packed.shape[0],
        "low": round(low, 1),
        "heights": base64.b64encode(packed.tobytes()).decode(),
        "points": points,
        **more,
    }


def _build(athlete_id: Any, activity_id: UUID, trail: bool) -> None:
    """Puts one together and keeps it."""
    with SessionLocal() as db:
        if db.get(RunTerrain, activity_id) is not None:
            return
        client, activity = _client(db, athlete_id), db.get(Activity, activity_id)
        if client is None or activity is None:
            raise ValueError("Nothing to build from.")
        points = course(client.get_streams(str((activity.source_data or {}).get("id")), STREAMS), activity.elevation_gain_meters)
        db.add(RunTerrain(activity_id=activity_id, data=build_scene(points, trail), fetched_at=datetime.now(timezone.utc)))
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
    if stored is None:
        if activity_id in _failed:
            _failed.discard(activity_id)
            raise ValueError("It couldn't be built.")
        _start(athlete.id, activity_id, run.type == "TrailRun")
        return {"building": True}
    return {"id": run.id, "km": run.km, **stored.data} if stored.data else None


if __name__ == "__main__":
    # If memory runs out, it's this that should go, not the server beside it.
    with open("/proc/self/oom_score_adj", "w") as score:
        score.write("900")
    _build(UUID(sys.argv[1]), UUID(sys.argv[2]), sys.argv[3] == "trail")
