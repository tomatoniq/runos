"""Makes app/wrapped/surveys/melbourne.json.gz: the middle of Melbourne as surveyed, each building in its real steps.

    curl -G 'https://data.melbourne.vic.gov.au/api/explore/v2.1/catalog/datasets/2023-building-footprints/exports/json' \
        --data-urlencode 'where=in_bbox(geo_point_2d, -37.8600, 144.9360, -37.8045, 144.9900)' -o survey.json
    python scripts/survey_melbourne.py survey.json app/wrapped/surveys/melbourne.json.gz streets.json microsoft.jsonl

2023 Building Footprints, City of Melbourne, CC BY 4.0. Only what can be made out from the air is kept, and south of the
Domain only what's near St Kilda Road.

The last two are for buildings along STREETS (see cities.py) that the open map has no height for: what it has there (Overpass,
`out body geom`), and Microsoft's Global ML Building Footprints (ODbL). Those have low buildings right and make tall ones far too
low, by much the same amount each time, going by the ones whose height is known. So that's put right, as well as it can be.
"""

import collections
import gzip
import json
import math
import sys
import zlib

from shapely.affinity import scale
from shapely.geometry import LineString, Point, Polygon, shape
from shapely.strtree import STRtree

from app.wrapped.cities import CITIES, STREETS
from app.wrapped.tracks import encode

FLAT, SLOPING, POINTED = 0, 1, 2  # roofs
ROOFS = {"Hip": SLOPING, "Gable": SLOPING, "Pyramid": POINTED}
LOOKS = 4  # kinds of front (see world3d.ts): a grid, ribs, glass and bands, each in tones from 0 (dark) to 9
GRID, RIBS, GLASS, BANDS = range(LOOKS)
BRIGHT = 99
# The best known, as they are. The rest get one of their own that never changes.
KNOWN = {
    "815210": (GLASS, 2),  # Eureka Tower
    "900483": (GLASS, 1),  # Australia 108
    "814763": (GRID, 8),  # 120 Collins Street
    "804817": (GRID, 8),  # Flinders Street Station
    "819362": (GRID, 6),  # St Paul's Cathedral
}
# Gold, on Eureka's top ten floors and round the waist of Australia 108: which building, from and to (metres).
GOLD = {"815210": (261.0, 298.0), "900483": (211.0, 221.0)}
STEEPLES = {"819362"}  # whose towers end in spires, which the survey has as blocks
# Bourke Place's stepped top, which the survey stops short of: how high each step goes, and its share of the tower's outline.
TOPS = {"807222": [(213.0, 0.72), (224.0, 0.42)]}
LEAST_M = 6.0  # lower buildings than this aren't worth drawing
M = 111_195


# What Microsoft says, and the middle height of the buildings it says that of.
REALLY = [(0, 4), (5, 6), (8, 10), (10, 14), (12, 22), (14.5, 31), (17.5, 34), (21, 45), (26, 55), (60, 110)]
TOWERS = {"apartments", "office", "hotel", "commercial", "residential"}
SOUTH = -37.8320
NEAR_M = 320.0


def really(said: float) -> float:
    for (a, low), (b, high) in zip(REALLY, REALLY[1:]):
        if said <= b:
            return low + (high - low) * (said - a) / (b - a)
    return said


def sizes(streets: str, microsoft: str) -> dict[str, float]:
    """Heights for the buildings on the open map that have none, by their number there."""
    said = [json.loads(line) for line in open(microsoft)]
    said = [(shape(f["geometry"]), f["properties"]["height"]) for f in said if f["properties"]["height"] > 0]
    said = [(p, h) for p, h in said if p.is_valid]
    tree = STRtree([p for p, _ in said])
    out = {}
    for el in json.load(open(streets))["elements"]:
        tags, line = el["tags"], [(p["lon"], p["lat"]) for p in el.get("geometry") or [] if p]
        if not tags.get("building") or tags.get("height") or tags.get("building:levels") or len(line) < 4:
            continue
        outline = Polygon(line)
        if not outline.is_valid:
            continue
        on = [(said[i][0].intersection(outline).area, said[i][1]) for i in tree.query(outline)]
        whole = sum(a for a, _ in on)
        if whole > 0.35 * outline.area:
            height = sum(a * h for a, h in on) / whole
            out[str(el["id"])] = round(really(height) if tags["building"] in TOWERS else max(4.0, height * 1.15), 1)
    return out


def main(source: str, target: str, streets: str = "", microsoft: str = "") -> None:
    road = LineString([(lng, lat) for lat, lng in STREETS["melbourne"][0][1]])
    by: dict[str, list[dict]] = collections.defaultdict(list)
    for row in json.load(open(source)):
        at = row["geo_point_2d"]
        if at["lat"] < SOUTH and road.distance(Point(at["lon"], at["lat"])) * M > NEAR_M:
            continue
        if row["footprint_type"] == "Structure" and row["geo_shape"]:
            by[row["structure_id"]].append(row)
    out: list[list] = []
    for which, rows in by.items():
        foot = min(r["structure_min_elevation"] for r in rows)
        tall = max(r["footprint_max_elevation"] for r in rows) - foot
        if tall < LEAST_M:
            continue
        fine = 0.4 if tall > 60 else 0.8  # metres its outline may be off by
        front, tone = KNOWN.get(which, (zlib.crc32(which.encode()) % LOOKS, zlib.crc32(which[::-1].encode()) % 10))
        look = 1 + front + LOOKS * tone if tall > 25 else 0
        for r in rows:
            start, top = r["footprint_min_elevation"] - foot, r["footprint_max_elevation"] - foot
            roof = ROOFS.get(r["roof_type"], FLAT)
            spire = roof == POINTED and top > 20
            if top - start < (1.4 if tall > 60 else 2.6) and not spire:
                continue
            whole = shape(r["geo_shape"]["geometry"])
            for part in getattr(whole, "geoms", [whole]):
                m2 = part.area * math.cos(math.radians(part.centroid.y)) * M * M
                if m2 < (12 if spire else 35 if tall > 60 else 70):
                    continue
                line = Polygon(part.exterior).simplify(fine / M)
                if not isinstance(line, Polygon) or len(line.exterior.coords) < 4:
                    continue
                slim = roof == FLAT and m2 < 160 and top - start > 3 * math.sqrt(m2)  # a spire or a mast
                slim = slim or (which in STEEPLES and (start > 50 or (start > 25 and m2 < 100)))
                low, high = GOLD.get(which, (0.0, 0.0))
                for a, b, how in ((start, min(top, low), look), (max(start, low), min(top, high), BRIGHT), (max(start, high), top, look)):
                    if b - a > 0.5:
                        out.append([encode((y, x) for x, y in line.exterior.coords), round(b, 1), round(a, 1), POINTED if slim else roof, how])
            if which in TOPS and top == tall:
                for (a, _), (b, share) in zip([(round(tall, 1), 1.0), *TOPS[which]], TOPS[which]):
                    out.append([encode((y, x) for x, y in scale(whole.convex_hull.simplify(fine / M), share, share).exterior.coords), b, a, FLAT, look])
    out.sort(key=lambda b: -b[1])
    body = {"credit": "City of Melbourne", "box": CITIES["melbourne"], "buildings": out, "sizes": sizes(streets, microsoft) if microsoft else {}}
    with open(target, "wb") as f, gzip.GzipFile(fileobj=f, mode="wb", mtime=0) as z:
        z.write(json.dumps(body, separators=(",", ":")).encode())
    print(len(out), "pieces of", len(by), "buildings, and", len(body["sizes"]), "sizes")


if __name__ == "__main__":
    main(*sys.argv[1:])
