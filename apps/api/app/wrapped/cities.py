"""City centres with a survey of their own, where the open map has few of the heights. Files made by scripts/survey_*.py."""

import gzip
import json
from functools import lru_cache
from pathlib import Path
from typing import Any

from shapely.geometry import Polygon, box
from shapely.strtree import STRtree

from app.wrapped.tracks import decode

Box = tuple[float, float, float, float]  # south, west, north, east
CITIES: dict[str, Box] = {"melbourne": (-37.8600, 144.9360, -37.8045, 144.9900)}
# Streets beyond the middle whose buildings are worth drawing, however low: how far either side (metres), and their line.
STREETS: dict[str, list[tuple[int, list[tuple[float, float]]]]] = {
    "melbourne": [
        (260, [(-37.8215, 144.9694), (-37.8258, 144.9711), (-37.8304, 144.9713), (-37.8327, 144.9718), (-37.8342, 144.9739), (-37.8362, 144.9753), (-37.8407, 144.9771), (-37.8451, 144.9787), (-37.8518, 144.9811), (-37.8563, 144.9825)]),  # St Kilda Road
        (200, [(-37.8745, 144.9765), (-37.8690, 144.9750), (-37.8655, 144.9730), (-37.8630, 144.9715), (-37.8590, 144.9680), (-37.8533, 144.9602), (-37.8480, 144.9520), (-37.8445, 144.9440), (-37.8430, 144.9380), (-37.8420, 144.9310)]),  # the front, from St Kilda to Port Melbourne
    ]
}
# What people there call a street, where that isn't what the signs say. The whole road south along the bay is Beach Road to
# anyone who runs or rides it, though it only takes that name after Brighton.
CALLED: dict[str, dict[str, str]] = {
    "melbourne": dict.fromkeys(("Jacka Boulevard", "Marine Parade", "Ormond Esplanade", "St Kilda Street", "Esplanade", "The Esplanade"), "Beach Road"),
}
CREDITS = {"melbourne": "City of Melbourne · Microsoft"}  # which their licences ask for (CC BY 4.0 and ODbL)
NEWER_M = 60.0  # a tower this high, where the survey has something much lower, has been built since


def city_in(bounds: Box) -> str | None:
    """The surveyed city whose centre is at least partly on this map."""
    south, west, north, east = bounds
    return next((name for name, (s, w, n, e) in CITIES.items() if s < north and n > south and w < east and e > west), None)


@lru_cache(maxsize=1)
def _survey(name: str) -> dict[str, Any]:
    with gzip.open(Path(__file__).parent / "surveys" / f"{name}.json.gz") as f:
        return json.load(f)


def sizes(name: str) -> dict[str, float]:
    """Heights for buildings the open map has none for, by their number on it."""
    return _survey(name)["sizes"]


def along_streets(name: str) -> str:
    """What to ask the open map for along its streets."""
    out = ""
    for metres, line in STREETS.get(name, []):
        there = f"(around:{metres}," + ",".join(f"{lat},{lng}" for lat, lng in line) + ")"
        out += f'way["building"]{there};relation["building"]{there};way["building:part"]{there};'
    return out


def surveyed(bounds: Box, made: list[tuple[Polygon, float, float, bool]]) -> tuple[list[tuple[Polygon, float, float, bool]], list[list[Any]]]:
    """The map's own buildings (outline, height, start, is it only a part) that the survey hasn't got, and the surveyed ones."""
    name = city_in(bounds)
    if name is None:
        return made, []
    south, west, north, east = bounds
    area = box(west, south, east, north)
    kept, outlines = [], []
    for piece in _survey(name)["buildings"]:
        outline = Polygon([(lng, lat) for lat, lng in decode(piece[0])])
        if outline.is_valid and area.contains(outline):
            kept.append(piece)
            outlines.append(outline)
    if not kept:
        return made, []
    tree = STRtree(outlines)

    def missing(outline: Polygon, height: float) -> bool:
        there = [kept[i][1] for i in tree.query(outline.representative_point(), predicate="intersects")]
        there += [kept[i][1] for i in tree.query(outline) if outlines[i].intersection(outline).area > 0.3 * outline.area]
        return not there or (height >= NEWER_M and height > 1.5 * max(there))

    return [m for m in made if missing(m[0], m[1])], kept
