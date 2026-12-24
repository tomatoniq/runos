"""Compact route lines for the city heatmaps.

A track is cleaned, trimmed, simplified and stored as encoded polylines (one per
unbroken stretch, separated by spaces).
"""

from __future__ import annotations

import math
from typing import Any, Iterable

Point = tuple[float, float]

# Cut from both ends of everyday runs so a heatmap doesn't point at a front door.
PRIVACY_TRIM_M = 250.0
SIMPLIFY_M = 6.0
# A jump this big between consecutive points is a GPS glitch or a paused watch, not running.
MAX_GAP_M = 400.0
SCRAP_M = 700.0
SCRAP_GAP_M = 100.0


def metres(a: Point, b: Point) -> float:
    """Flat-earth distance: accurate enough between neighbouring track points."""
    x = (b[1] - a[1]) * math.cos(math.radians((a[0] + b[0]) / 2))
    return math.hypot(x, b[0] - a[0]) * 111_195


def trim_start(points: list[Point], distance: float) -> list[Point]:
    gone = 0.0
    for i in range(1, len(points)):
        gone += metres(points[i - 1], points[i])
        if gone >= distance:
            return points[i:]
    return []


def trim_ends(points: list[Point], distance: float) -> list[Point]:
    """Drop everything within ``distance`` along the route of either end, and any
    later pass within that distance of the start or finish (out-and-back, laps)."""
    if not points:
        return []
    start, end = points[0], points[-1]
    inner = trim_start(trim_start(points, distance)[::-1], distance)[::-1]
    return [p for p in inner if metres(p, start) >= distance and metres(p, end) >= distance]


def split_gaps(points: list[Point], gap: float = MAX_GAP_M) -> list[list[Point]]:
    parts: list[list[Point]] = []
    for p in points:
        if parts and metres(parts[-1][-1], p) <= gap:
            parts[-1].append(p)
        else:
            parts.append([p])
    return [part for part in parts if len(part) > 1]


def without_scraps(lines: list[str]) -> list[str]:
    """A run's stored lines minus short ones floating on their own.

    Cutting the circle around the start leaves these when a run comes out of its far side. On a map
    they look like dots in the middle of nowhere, and they ring the very place being hidden.
    """
    if len(lines) < 2:
        return lines
    parts = [decode(line) for line in lines]
    kept = []
    for i, part in enumerate(parts):
        others = [p for j, other in enumerate(parts) if j != i for p in other]
        short = sum(metres(a, b) for a, b in zip(part, part[1:])) < SCRAP_M
        if not (short and others and min(metres(p, q) for p in (part[0], part[-1]) for q in others) > SCRAP_GAP_M):
            kept.append(lines[i])
    return kept


def simplify(points: list[Point], tolerance: float = SIMPLIFY_M) -> list[Point]:
    """Douglas-Peucker, iterative."""
    if len(points) < 3:
        return points
    k = math.cos(math.radians(points[0][0]))
    xy = [(p[1] * k * 111_195, p[0] * 111_195) for p in points]
    keep = {0, len(points) - 1}
    stack = [(0, len(points) - 1)]
    while stack:
        lo, hi = stack.pop()
        (ax, ay), (bx, by) = xy[lo], xy[hi]
        dx, dy = bx - ax, by - ay
        length2 = dx * dx + dy * dy
        far, far_d = -1, tolerance
        for i in range(lo + 1, hi):
            px, py = xy[i]
            t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / length2)) if length2 else 0.0
            d = math.hypot(px - ax - t * dx, py - ay - t * dy)
            if d > far_d:
                far, far_d = i, d
        if far >= 0:
            keep.add(far)
            stack += [(lo, far), (far, hi)]
    return [points[i] for i in sorted(keep)]


def encode(points: Iterable[Point]) -> str:
    """Google encoded polyline, 5 decimal places."""
    out: list[str] = []
    last = [0, 0]
    for p in points:
        for axis in (0, 1):
            value = round(p[axis] * 1e5)
            delta, last[axis] = value - last[axis], value
            n = ~(delta << 1) if delta < 0 else delta << 1
            while n >= 0x20:
                out.append(chr((0x20 | (n & 0x1F)) + 63))
                n >>= 5
            out.append(chr(n + 63))
    return "".join(out)


def decode(line: str) -> list[Point]:
    points: list[Point] = []
    values = [0, 0]
    i = axis = 0
    while i < len(line):
        shift = result = 0
        while True:
            b = ord(line[i]) - 63
            i += 1
            result |= (b & 0x1F) << shift
            shift += 5
            if b < 0x20:
                break
        values[axis] += ~(result >> 1) if result & 1 else result >> 1
        if axis:
            points.append((values[0] / 1e5, values[1] / 1e5))
        axis ^= 1
    return points


def compact_track(payload: dict[str, Any], *, is_race: bool) -> str:
    """Encoded lines for an Intervals map payload; "" when nothing usable is left."""
    points = [
        (float(p[0]), float(p[1]))
        for p in payload.get("latlngs") or []
        if isinstance(p, (list, tuple)) and len(p) >= 2 and p[0] is not None and p[1] is not None
    ]
    if not is_race:
        points = trim_ends(points, PRIVACY_TRIM_M)
    return " ".join(encode(simplify(part)) for part in split_gaps(points))
