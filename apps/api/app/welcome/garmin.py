"""Runs from the file Garmin gives anybody who asks for all their data, for people who'd rather not use Intervals.

The file is opened on their own device (see web/src/app/welcome/garmin.ts), and only what's needed of their activities is sent
here. The readings are kept, as there's nowhere to ask for them again: replays and 3D maps are made from them.
"""

from __future__ import annotations

import json
import threading
import zlib
from datetime import datetime, timedelta, timezone
from typing import Any
from uuid import UUID

from pydantic import BaseModel, Field, model_validator
from sqlalchemy.orm import Session

from app.db.models import Activity, ActivityLocation, RaceRecording, RunPower, RunReadings, RunSpeed
from app.wrapped.intensity import BIN_MS, histogram
from app.wrapped.locations import route_centre
from app.wrapped.tracks import compact_track

SOURCE = "garmin_file"
MOST_READINGS = 12_000
SAME_RUN_S = 90  # started this close together, it's the same one from somewhere else
Column = list[float | None]


class Readings(BaseModel):
    time: list[float] = Field(max_length=MOST_READINGS)
    distance: Column = Field(max_length=MOST_READINGS)
    lat: Column = Field(max_length=MOST_READINGS)
    lng: Column = Field(max_length=MOST_READINGS)
    altitude: Column = Field(max_length=MOST_READINGS)
    heartrate: Column = Field(max_length=MOST_READINGS)
    speed: Column = Field(max_length=MOST_READINGS)
    watts: Column = Field(max_length=MOST_READINGS)

    @model_validator(mode="after")
    def as_long_as_each_other(self):
        if len({len(getattr(self, name)) for name in type(self).model_fields}) != 1:
            raise ValueError("Every column has to be as long as the others.")
        return self


class Done(BaseModel):
    """One activity. ``readings`` only for runs."""

    start: datetime
    offset_s: int = Field(ge=-54_000, le=54_000)  # from UTC, where it was
    kind: str = Field(pattern=r"^[A-Za-z]{2,30}$")
    name: str | None = Field(default=None, max_length=200)
    metres: float = Field(ge=0, le=1_000_000)
    moving_s: int = Field(ge=0, le=700_000)
    elapsed_s: int = Field(ge=0, le=2_000_000)
    climb_m: float | None = Field(default=None, ge=0, le=60_000)
    calories: float | None = Field(default=None, ge=0, le=60_000)
    hr_avg: float | None = Field(default=None, ge=20, le=260)
    hr_max: float | None = Field(default=None, ge=20, le=260)
    watts_avg: float | None = Field(default=None, ge=0, le=2500)
    readings: Readings | None = None


class Batch(BaseModel):
    activities: list[Done] = Field(max_length=400)


def pack(readings: dict[str, list]) -> bytes:
    return zlib.compress(json.dumps(readings, separators=(",", ":")).encode(), 6)


def readings_of(db: Session, activity_id: UUID) -> dict[str, list] | None:
    """A run's readings by the names Intervals has for them, if they're kept here."""
    kept = db.get(RunReadings, activity_id)
    if kept is None:
        return None
    r = json.loads(zlib.decompress(kept.data))
    return {
        "time": r["time"], "distance": r["distance"], "altitude": r["altitude"], "heartrate": r["heartrate"], "velocity_smooth": r["speed"], "watts": r["watts"],
        "latlng": [[a, b] for a, b in zip(r["lat"], r["lng"])],
    }  # fmt: skip


def take(db: Session, athlete_id: UUID, activities: list[Done]) -> int:
    """Keeps the ones that aren't here yet, wherever they came from. How many that was."""
    if not activities:
        return 0
    starts = [a.start if a.start.tzinfo else a.start.replace(tzinfo=timezone.utc) for a in activities]
    near = db.query(Activity.started_at).filter(
        Activity.athlete_id == athlete_id, Activity.started_at >= min(starts) - timedelta(seconds=SAME_RUN_S), Activity.started_at <= max(starts) + timedelta(seconds=SAME_RUN_S)
    )
    here = [(s if s.tzinfo else s.replace(tzinfo=timezone.utc)).timestamp() for (s,) in near]
    now, added = datetime.now(timezone.utc), 0
    for a, start in zip(activities, starts):
        if start > now + timedelta(days=1) or start.year < 2000 or any(abs(start.timestamp() - s) < SAME_RUN_S for s in here):
            continue
        here.append(start.timestamp())
        key = f"garmin-{int(start.timestamp())}"
        local = (start + timedelta(seconds=a.offset_s)).replace(tzinfo=None)
        made = Activity(
            athlete_id=athlete_id, source=SOURCE, external_id=key, started_at=start, name=a.name or a.kind, activity_type=a.kind, elapsed_time_seconds=a.elapsed_s, moving_time_seconds=a.moving_s,
            distance_meters=a.metres, elevation_gain_meters=a.climb_m, calories=a.calories, average_heart_rate=a.hr_avg, maximum_heart_rate=a.hr_max, average_power_watts=a.watts_avg,
            source_data={"id": key, "source": "GARMIN_FILE", "start_date_local": local.isoformat(timespec="seconds"), "race": False}, created_at=now, updated_at=now,
        )  # fmt: skip
        db.add(made)
        db.flush()
        added += 1
        if a.readings:
            r = a.readings.model_dump()
            route = {"latlngs": [[x, y] for x, y in zip(r["lat"], r["lng"])]}
            centre = route_centre(route)
            db.add(ActivityLocation(activity_id=made.id, has_gps=centre is not None, lat=centre[0] if centre else None, lng=centre[1] if centre else None, track=compact_track(route) if centre else "", fetched_at=now))
            db.add(RunSpeed(activity_id=made.id, bins=histogram(r["time"], r["speed"], BIN_MS), fetched_at=now))
            db.add(RunPower(activity_id=made.id, bins=histogram(r["time"], r["watts"], 1), fetched_at=now))
            db.add(RunReadings(activity_id=made.id, data=pack(r)))
    db.commit()
    return added


def has_any(db: Session, athlete_id: UUID) -> bool:
    return db.query(Activity.id).filter(Activity.athlete_id == athlete_id, Activity.source == SOURCE).first() is not None


def mark_races(db: Session, athlete_id: UUID, races: set[UUID]) -> int:
    """Makes these the races among the runs that came from the file. How many changed."""
    changed = 0
    for a in db.query(Activity).filter(Activity.athlete_id == athlete_id, Activity.source == SOURCE):
        data = a.source_data or {}
        if bool(data.get("race")) != (a.id in races):
            a.source_data = {**data, "race": a.id in races}
            recording = db.get(RaceRecording, a.id)  # a race's is stretched to its official distance
            if recording is not None:
                db.delete(recording)
            changed += 1
    db.commit()
    return changed


_finishing: set[UUID] = set()
_lock = threading.Lock()


def finish(athlete_id: UUID) -> None:
    """What's worked out from the runs once they're here, in the background."""
    with _lock:
        if athlete_id in _finishing:
            return
        _finishing.add(athlete_id)
    threading.Thread(target=_finish, args=(athlete_id,), daemon=True).start()


def _finish(athlete_id: UUID) -> None:
    import logging

    from app.db.models import Athlete
    from app.db.session import SessionLocal
    from app.welcome.places import name_places
    from app.wrapped.best_race import fetch_missing_recordings
    from app.wrapped.weather import fetch_missing_weather

    try:
        with SessionLocal() as db:
            fetch_missing_recordings(db, db.get(Athlete, athlete_id), time_budget_s=120)
            name_places(db, athlete_id)
            for _ in range(20):
                if not fetch_missing_weather(db, athlete_id)["saved"]:
                    break
    except Exception:
        logging.getLogger("welcome").exception("finishing a Garmin file")
    finally:
        with _lock:
            _finishing.discard(athlete_id)
