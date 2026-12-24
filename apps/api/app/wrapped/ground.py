"""New ground: which roads were run for the first time this year.

New ground is what was never run before the year began, so every run over it that year counts as
being on new ground, but its length counts once. Runs are compared on a 12.5 m grid. GPS wanders and
the maps draw a line about 200 m wide, so a stretch is only new if it gets well away from everything
run before: over 100 m away for 500 m, or for 300 m if it gets 200 m away.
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
AT_ROAD_M, AWAY_M, FAR_AWAY_M = 25.0, 100.0, 200.0
SHIFTS = [2 * o for o in _within(6)[1:]]  # up to 150 m, in 25 m steps
SAME_LENGTH = _within(3)  # 37.5 m: looser, so a wandering GPS doesn't count one road twice

MIN_NEW_M = 1000.0  # less than this in a city isn't worth pointing out
MIN_AWAY_M = 500.0  # how long a stretch must stay AWAY_M from old ground
MIN_FAR_AWAY_M = 300.0  # the same if it gets FAR_AWAY_M: too far for GPS drift, but not a speck on the map
MAX_BRANCH_M = 200.0  # how much of the way back to the old road is new with it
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


BLOCK = int(FAR_AWAY_M / SQUARE_M)  # squares
CIRCLE = sorted(
    (math.hypot(r, c) * SQUARE_M, r * ROW + c)
    for r in range(-BLOCK, BLOCK + 1)
    for c in range(-BLOCK, BLOCK + 1)
    if math.hypot(r, c) <= BLOCK
)


class Known:
    """Squares run in earlier years, and how far any other square is from them."""

    def __init__(self, squares: set[int]):
        self.squares = squares
        self._blocks = {self._block(s) for s in squares}
        self._distance: dict[int, float] = {}

    def _block(self, square_id: int) -> tuple[int, int]:
        row = (square_id + ROW // 2) // ROW
        return row // BLOCK, (square_id - row * ROW) // BLOCK

    def distance(self, square_id: int) -> float:
        """Metres to the nearest known square, or infinity beyond FAR_AWAY_M."""
        if square_id in self.squares:
            return 0.0
        if square_id not in self._distance:
            r, c = self._block(square_id)
            nearby = any((r + i, c + j) in self._blocks for i in (-1, 0, 1) for j in (-1, 0, 1))
            self._distance[square_id] = (
                next((d for d, o in CIRCLE if square_id + o in self.squares), math.inf) if nearby else math.inf
            )
        return self._distance[square_id]


def fresh_stretches(steps: Walk, known: Known) -> list[Walk]:
    """The parts of a line that get well away from every run in ``known``."""
    away = [known.distance(s) for s, *_ in steps]
    at = [0.0]  # metres covered before each step
    for *_, m in steps:
        at.append(at[-1] + m)

    def joined(spans: list[list[int]]) -> list[list[int]]:
        out: list[list[int]] = []
        for start, end in spans:
            if out and at[start] - at[out[-1][1]] < MAX_KNOWN_GAP_M:
                out[-1][1] = end
            else:
                out.append([start, end])
        return out

    spans: list[list[int]] = []
    for i, d in enumerate(away):
        if d > AWAY_M:
            if spans and spans[-1][1] == i:
                spans[-1][1] = i + 1
            else:
                spans.append([i, i + 1])
    fresh: list[list[int]] = []
    for start, end in joined(spans):
        needed = MIN_FAR_AWAY_M if max(away[start:end]) > FAR_AWAY_M else MIN_AWAY_M
        whole = (start, end) == (0, len(steps))  # a short run in a new city
        if at[end] - at[start] < needed and not whole:
            continue
        # Start where it leaves the old road, so a new branch isn't drawn with a gap.
        first, last = start, end
        while first > 0 and away[first - 1] > AT_ROAD_M and at[start] - at[first - 1] <= MAX_BRANCH_M:
            first -= 1
        while last < len(steps) and away[last] > AT_ROAD_M and at[last + 1] - at[end] <= MAX_BRANCH_M:
            last += 1
        fresh.append([max(first, fresh[-1][1]) if fresh else first, last])
    return [steps[a:b] for a, b in joined(fresh)]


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

    known = Known(set())  # every earlier year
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
            known = Known(known.squares | done)
            done, current = set(), run.local.year
        if is_shifted([s for w in walks for s in w], known.squares):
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
