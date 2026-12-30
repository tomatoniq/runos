"""Recordings of runs, so they can be replayed, and the year's best race: the personal best worth most by VDOT.

VDOT (Daniels and Gilbert) scores a race by its distance and time, so that different distances can be compared.
"""

from __future__ import annotations

import math
import time
from bisect import bisect_left
from datetime import datetime, timezone
from typing import Any
from uuid import UUID

from sqlalchemy.orm import Session

from app.db.models import Activity, Athlete, IntervalsConnection, RaceRecording, RunReadings
from app.intervals.client import IntervalsAPIError, IntervalsClient
from app.intervals.service import client_for
from app.wrapped.service import Run, load_year_activities, race_category

# The formula is for efforts from a few minutes to a few hours, so no ultras.
OFFICIAL_M = {"5K": 5000.0, "10K": 10000.0, "Half Marathon": 21097.5, "Marathon": 42195.0}
STREAMS = "time,distance,latlng,heartrate"
MAX_POINTS = 260


def vdot(metres: float, seconds: float) -> float:
    minutes = seconds / 60
    speed = metres / minutes
    oxygen = -4.60 + 0.182258 * speed + 0.000104 * speed**2
    share = 0.8 + 0.1894393 * math.exp(-0.012778 * minutes) + 0.2989558 * math.exp(-0.1932605 * minutes)
    return oxygen / share


def best_race(year: int, runs_all: list[Run]) -> tuple[Run, float] | None:
    """The year's personal best (or first go at a distance) with the highest VDOT."""
    fastest: dict[str, float] = {}
    found: tuple[Run, float] | None = None
    for run in sorted((r for r in runs_all if r.is_race), key=lambda r: r.local):
        category = race_category(run.km)
        if category not in OFFICIAL_M or not run.race_time_s:
            continue
        if run.race_time_s >= fastest.get(category, math.inf):
            continue
        fastest[category] = run.race_time_s
        score = vdot(OFFICIAL_M[category], run.race_time_s)
        if run.local.year == year and (found is None or score > found[1]):
            found = (run, score)
    return found


def _at(xs: list[float], ys: list[float | None], x: float) -> float | None:
    """``ys`` at ``x``, between the two nearest samples."""
    i = min(max(bisect_left(xs, x), 1), len(xs) - 1)
    a, b, before, after = xs[i - 1], xs[i], ys[i - 1], ys[i]
    if before is None or after is None:
        return after if before is None else before
    return before + (after - before) * (min(max((x - a) / (b - a), 0), 1) if b > a else 1)


def condense(streams: dict[str, list], metres: float, seconds: float) -> dict[str, Any]:
    """A recording as evenly spaced points and a split for each kilometre; {} when there's no route.

    A watch never measures a course exactly, so its distance and time are stretched to the official ones.
    """
    rows = [
        (d, t, p, h)
        for d, t, p, h in zip(
            streams.get("distance") or [],
            streams.get("time") or [],
            streams.get("latlng") or [],
            streams.get("heartrate") or [None] * len(streams.get("time") or []),
        )
        if d is not None and t is not None and isinstance(p, (list, tuple)) and None not in p
    ]
    if len(rows) < 20 or rows[-1][0] <= rows[0][0] or rows[-1][1] <= rows[0][1]:
        return {}
    d0, t0 = rows[0][0], rows[0][1]
    by_m = metres / (rows[-1][0] - d0)
    by_s = seconds / (rows[-1][1] - t0)
    at = [(r[0] - d0) * by_m for r in rows]
    clock = [(r[1] - t0) * by_s for r in rows]
    lats, lngs, hearts = [r[2][0] for r in rows], [r[2][1] for r in rows], [r[3] for r in rows]

    count = min(MAX_POINTS, len(rows))
    points = []
    for i in range(count):
        m = metres * i / (count - 1)
        heart = _at(at, hearts, m)
        points.append(
            [round(_at(at, lats, m), 6), round(_at(at, lngs, m), 6), round(m), round(_at(at, clock, m), 1), round(heart) if heart else None]
        )

    splits, start = [], 0.0
    while start < metres - 1:
        end = min(start + 1000, metres)
        inside = [h for m, h in zip(at, hearts) if h and start <= m <= end]
        splits.append(
            {
                "to_m": round(end, 1),
                "s": round(_at(at, clock, end) - _at(at, clock, start), 1),
                "hr": round(sum(inside) / len(inside)) if inside else None,
            }
        )
        start = end
    return {"points": points, "splits": splits}


def _official(run: Run) -> tuple[float, float]:
    """The distance and time to stretch a recording to: the course's for a race, otherwise what the watch said."""
    if run.is_race:
        return OFFICIAL_M.get(race_category(run.km), run.km * 1000), run.race_time_s
    return run.km * 1000, run.moving_s


def _client(db: Session, athlete_id: Any) -> IntervalsClient | None:
    connection = (
        db.query(IntervalsConnection)
        .filter(IntervalsConnection.athlete_id == athlete_id, IntervalsConnection.status == "active")
        .first()
    )
    return client_for(connection) if connection else None


def readings(db: Session, client: IntervalsClient | None, activity: Activity, types: str) -> dict[str, list]:
    """From here if they're kept, and otherwise from Intervals."""
    from app.welcome.garmin import readings_of

    kept = readings_of(db, activity.id)
    if kept is not None or client is None:
        return kept or {}
    return client.get_streams(str((activity.source_data or {}).get("id")), types)


def _fetch(db: Session, client: IntervalsClient | None, activity: Activity, run: Run) -> dict[str, Any]:
    """Gets a run's recording and keeps it. Raises when Intervals can't be reached, so it's tried again."""
    data: dict[str, Any] = {}
    try:
        streams = readings(db, client, activity, STREAMS)
        data = condense(streams, *_official(run))
    except IntervalsAPIError as exc:
        if exc.status_code not in (404, 422):
            raise
    db.merge(RaceRecording(activity_id=activity.id, data=data, fetched_at=datetime.now(timezone.utc)))
    db.commit()
    return data


def fetch_missing_recordings(db: Session, athlete: Athlete, time_budget_s: float = 12.0) -> int:
    """Gets the recordings of the races, newest first, once each."""
    runs, _, _ = load_year_activities(db, athlete.id, datetime.now(timezone.utc).year)
    races = {UUID(r.id): r for r in runs if r.is_race}
    stored = {i for (i,) in db.query(RaceRecording.activity_id).filter(RaceRecording.activity_id.in_(races))}
    missing = sorted((i for i in races if i not in stored), key=lambda i: races[i].local, reverse=True)
    client = _client(db, athlete.id) if missing else None
    if client is None:  # only those that need nobody's help
        own = {i for (i,) in db.query(RunReadings.activity_id).filter(RunReadings.activity_id.in_(missing))}
        missing = [i for i in missing if i in own]
    began, fetched = time.monotonic(), 0
    for activity_id in missing:
        if time.monotonic() - began > time_budget_s:
            break
        try:
            _fetch(db, client, db.get(Activity, activity_id), races[activity_id])
        except IntervalsAPIError:
            break
        fetched += 1
    return fetched


def load_recording(db: Session, athlete_id: Any, activity_id: UUID, *, year: int | None = None, fetch: bool = True) -> dict[str, Any] | None:
    """One run's recording, got from Intervals the first time if ``fetch``. None when there's no route to replay."""
    runs, _, _ = load_year_activities(db, athlete_id, datetime.now(timezone.utc).year)
    run = next((r for r in runs if r.id == str(activity_id) and year in (None, r.local.year)), None)
    if run is None:
        return None
    stored = db.get(RaceRecording, activity_id)
    data = stored.data if stored else {}
    if stored is None and fetch and ((client := _client(db, athlete_id)) or db.get(RunReadings, activity_id)):
        data = _fetch(db, client, db.get(Activity, activity_id), run)
    if not data:
        return None
    metres, seconds = _official(run)
    scored = run.is_race and race_category(run.km) in OFFICIAL_M
    return {"id": run.id, "vdot": round(vdot(metres, seconds), 1) if scored else None, "km": metres / 1000, **data}


def load_best_race(db: Session, year: int, runs_all: list[Run]) -> dict[str, Any] | None:
    """The best race's id, score and recording; None without a recording to replay."""
    best = best_race(year, runs_all)
    recording = db.get(RaceRecording, UUID(best[0].id)) if best else None
    if best is None or recording is None or not recording.data:
        return None
    return {"id": best[0].id, "vdot": round(best[1], 1), "km": OFFICIAL_M[race_category(best[0].km)] / 1000, **recording.data}
