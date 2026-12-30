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
CITIES: dict[str, Box] = {"melbourne": (-37.8320, 144.9360, -37.8045, 144.9775)}
CREDITS = {"melbourne": "City of Melbourne"}  # which its licence asks for (CC BY 4.0)
NEWER_M = 60.0  # a tower this high, where the survey has something much lower, has been built since


def city_in(bounds: Box) -> str | None:
    """The surveyed city whose centre is at least partly on this map."""
    south, west, north, east = bounds
    return next((name for name, (s, w, n, e) in CITIES.items() if s < north and n > south and w < east and e > west), None)


@lru_cache(maxsize=1)
def _pieces(name: str) -> list[list[Any]]:
    with gzip.open(Path(__file__).parent / "surveys" / f"{name}.json.gz") as f:
        return json.load(f)["buildings"]


def surveyed(bounds: Box, made: list[tuple[Polygon, float, float, bool]]) -> tuple[list[tuple[Polygon, float, float, bool]], list[list[Any]]]:
    """The map's own buildings (outline, height, start, is it only a part) that the survey hasn't got, and the surveyed ones."""
    name = city_in(bounds)
    if name is None:
        return made, []
    south, west, north, east = bounds
    area = box(west, south, east, north)
    kept, outlines = [], []
    for piece in _pieces(name):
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
