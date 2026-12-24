"""New ground: which roads were run for the first time this year.

New ground is what was never run before the year began, so every run over it that year counts as
being on new ground, but its length counts once. Runs are compared on a 12.5 m grid, where a spot is
known if an earlier run came within about 25 m: GPS wanders, but the far side of a big road is
somewhere new.
"""

from __future__ import annotations

import math
from collections import defaultdict
from typing import Any

from app.wrapped.service import CITY_REACH_KM, Run, cluster_runs, haversine_km, infer_missing_locations
from app.wrapped.tracks import Point, decode, encode, metres, simplify

SQUARE_M = 12.5
STEP_M = 10.0
M_PER_DEG = 111_195
ROW = 10_000_000  # square id = row * ROW + column


def _within(squares: int) -> list[int]:
    """Offsets to every square in a circle, nearest first."""
    span = range(-squares, squares + 1)
    circle = [(r * r + c * c, r * ROW + c) for r in span for c in span if r * r + c * c <= squares**2]
    return [offset for _, offset in sorted(circle)]


SAME_ROAD = _within(2)  # 25 m
SHIFTS = [2 * o for o in _within(6)[1:]]  # up to 150 m, in 25 m steps
SAME_LENGTH = _within(3)  # 37.5 m: looser, so a wandering GPS doesn't count one road twice

MIN_NEW_M = 1000.0  # less than this in a city isn't worth pointing out
MIN_FRESH_M = 150.0  # shorter new stretches of a known road are GPS wobble or crossing the road
MAX_KNOWN_GAP_M = 150.0  # shorter known bits between new stretches are just crossing an old route
MIN_SHIFTED_M = 3000.0
MAX_FITS = 6  # neighbouring shifts that all line up a winding run
LAP_M = 250.0  # back on the same ground after this far is a lap or the way home

Walk = list[tuple[int, Point, float]]  # square, position, metres covered


def _column_scale(lat: float) -> float:
    # Fixed within each degree of latitude, so squares in neighbouring rows line up.
    return math.cos(math.radians(math.floor(lat) + 0.5)) * M_PER_DEG / SQUARE_M


def square(p: Point) -> int:
    return round(p[0] * M_PER_DEG / SQUARE_M) * ROW + round(p[1] * _column_scale(p[0]))


def walk(line: str) -> Walk:
    points, steps = decode(line), []
    for a, b in zip(points, points[1:]):
        d = metres(a, b)
        n = max(1, math.ceil(d / STEP_M))
        for i in range(n):
            p = (a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n)
            steps.append((square(p), p, d / n))
    return steps


def fresh_stretches(steps: Walk, known: set[int]) -> list[Walk]:
    """The parts of a line that no run in ``known`` came near."""
    near: dict[int, bool] = {}
    parts: list[tuple[bool, Walk]] = []
    for step in steps:
        square_id = step[0]
        if square_id not in near:
            near[square_id] = any(square_id + o in known for o in SAME_ROAD)
        if not parts or parts[-1][0] != near[square_id]:
            parts.append((near[square_id], []))
        parts[-1][1].append(step)
    if len(parts) == 1:
        return [] if parts[0][0] else [steps]
    fresh: list[Walk] = []
    gap: Walk = []
    for is_known, part in parts:
        if is_known or sum(m for *_, m in part) < MIN_FRESH_M:
            gap += part
        elif fresh and sum(m for *_, m in gap) < MAX_KNOWN_GAP_M:
            fresh[-1] += gap + part
            gap = []
        else:
            fresh.append(part)
            gap = []
    return fresh


def is_shifted(steps: Walk, known: set[int]) -> bool:
    """Whether a whole run sits beside roads already run, off by one constant distance.

    A watch can be ~100 m out from start to finish. Real parallel paths don't keep the same
    offset through every bend, so a single shift that lines up the entire run gives it away.
    """
    if sum(m for *_, m in steps) < MIN_SHIFTED_M:
        return False
    sample = [s for s, *_ in steps[:: max(1, len(steps) // 60)]]
    if sum(any(s + o in known for o in SAME_ROAD) for s in sample) > 0.3 * len(sample):
        return False

    def lines_up(shift: int) -> bool:
        misses = 0
        for s in sample:
            if not any(s + shift + o in known for o in SAME_ROAD):
                misses += 1
                if misses > 0.1 * len(sample):
                    return False
        return True

    # A straight road fits any parallel one, however far it slides along it: that proves nothing.
    return 0 < sum(map(lines_up, SHIFTS)) <= MAX_FITS


def first_time_m(stretches: list[Walk], done: set[int]) -> float:
    """Metres of one run's new stretches not near ``done``, each counted once however many laps."""
    visited: dict[int, float] = {}
    at = total = 0.0
    for step, _, m in (s for part in stretches for s in part):
        at += m
        if not any(step + o in done or visited.get(step + o, math.inf) < at - LAP_M for o in SAME_LENGTH):
            total += m
        visited.setdefault(step, at)
    return total


def new_ground(year: int, runs_all: list[Run], tracks: dict[str, str]) -> dict[str, Any]:
    """New ground in the year and the one before, and for each of the year's places that had some.

    ``places`` is {place index: {"new_km", "fresh": encoded lines}}.
    """
    located = [r for r in infer_missing_locations(runs_all) if r.local.year <= year and r.lat is not None]
    # Same order and index as the year's places.
    clusters = cluster_runs([r for r in located if r.local.year == year])
    place_of = {r.id: i for i, c in enumerate(clusters) for r in c["runs"]}

    known: set[int] = set()  # squares of every earlier year
    done: set[int] = set()  # the same for this year so far
    current = None
    totals: dict[int, float] = {}  # year: new metres
    metres_new: dict[int, float] = defaultdict(float)
    lines_new: dict[int, list[str]] = defaultdict(list)
    for run in sorted(located, key=lambda r: r.local):
        lines = [
            line
            for line in (tracks.get(run.id) or "").split()
            if haversine_km((run.lat, run.lng), decode(line)[0]) <= CITY_REACH_KM
        ]
        walks = [w for w in map(walk, lines) if w]
        # A track much longer than the run is a GPS that jumped around: not real roads.
        if not walks or sum(m for w in walks for *_, m in w) > run.km * 1250 + 500:
            continue
        if run.local.year != current:
            known |= done
            done, current = set(), run.local.year
        if is_shifted([s for w in walks for s in w], known):
            continue
        squares = {s for w in walks for s, *_ in w}
        if current >= year - 1:  # older runs just need to be known
            fresh = [part for w in walks for part in fresh_stretches(w, known)]
            fresh_m = first_time_m(fresh, done)
            totals[current] = totals.get(current, 0.0) + fresh_m
            if current == year:
                metres_new[place_of[run.id]] += fresh_m
                lines_new[place_of[run.id]] += [encode(simplify([p for _, p, _ in part])) for part in fresh]
        done |= squares
    return {
        "km": round(totals.get(year, 0.0) / 1000, 1),
        "previous_km": round(totals[year - 1] / 1000, 1) if year - 1 in totals else None,
        "places": {
            i: {"new_km": round(m / 1000, 1), "fresh": lines_new[i]} for i, m in metres_new.items() if m >= MIN_NEW_M
        },
    }
