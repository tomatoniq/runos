"""Somebody's whole history, brought in from Intervals in the background when they set up.

First what every activity was, a month at a time from the newest back, so that this year is there first. Then what each run
looked like: its route, its pace and power second by second, its weather. That's a couple of requests a run, so years of them
take a while. What's done is counted from what's stored, so if the server restarts it carries on from there when it's next
asked how it's going.
"""

from __future__ import annotations

import logging
import threading
import time
from datetime import date, datetime, timedelta, timezone
from typing import Any
from uuid import UUID

from sqlalchemy.orm import Session

from app.db.models import Activity, ActivityLocation, Athlete, IntervalsConnection, RunPower, RunSpeed
from app.db.session import SessionLocal
from app.intervals.activity_sync import IntervalsActivitySyncError, sync_intervals_activities, withheld
from app.intervals.client import IntervalsAPIError
from app.intervals.service import client_for
from app.welcome.places import name_places
from app.wrapped.best_race import fetch_missing_recordings
from app.wrapped.intensity import fetch_missing_details
from app.wrapped.locations import fetch_missing_locations
from app.wrapped.resync import month_windows
from app.wrapped.service import RUN_TYPES
from app.wrapped.weather import fetch_missing_weather

log = logging.getLogger("welcome")

_jobs: dict[UUID, dict[str, Any]] = {}
_lock = threading.Lock()


def job_of(athlete_id: UUID) -> dict[str, Any] | None:
    with _lock:
        job = _jobs.get(athlete_id)
        return dict(job) if job else None


def is_running(athlete_id: UUID) -> bool:
    return (job_of(athlete_id) or {}).get("status") == "running"


def start(athlete_id: UUID) -> dict[str, Any]:
    with _lock:
        job = _jobs.get(athlete_id)
        if job and job["status"] == "running":
            return dict(job)
        _jobs[athlete_id] = job = {"status": "running", "stage": "activities", "months_done": 0, "months_total": 0, "error": None}
    threading.Thread(target=_run, args=(athlete_id,), daemon=True).start()
    return dict(job)


CHECK_EVERY_S = 6 * 3600
_checked: dict[UUID, float] = {}


def catch_up(athlete_id: UUID) -> None:
    """Now and then, looks for runs that have turned up in Intervals since, however old. A watch's whole history can take days
    to get there, and the everyday sync only looks from the newest run on."""
    now = time.monotonic()
    with _lock:
        if now - _checked.get(athlete_id, -CHECK_EVERY_S) < CHECK_EVERY_S or (_jobs.get(athlete_id) or {}).get("status") == "running":
            return
        _checked[athlete_id] = now
    threading.Thread(target=_look, args=(athlete_id,), daemon=True).start()


def _look(athlete_id: UUID) -> None:
    try:
        with SessionLocal() as db:
            connection = db.query(IntervalsConnection).filter_by(athlete_id=athlete_id, status="active", kind="oauth").first()
            if connection is None:
                return
            there = {str(a.get("id")) for a in client_for(connection).list_activities("id,source,start_date") if not withheld(a)}
            here = {i for (i,) in db.query(Activity.external_id).filter(Activity.athlete_id == athlete_id)}
            counts = progress(db, athlete_id)
        if there - here or counts["routes"] < counts["runs"] or counts["details"] < counts["runs"]:
            start(athlete_id)
    except Exception:
        log.exception("catching up")


def _note(athlete_id: UUID, **changes: Any) -> None:
    with _lock:
        _jobs[athlete_id].update(changes)


def progress(db: Session, athlete_id: UUID) -> dict[str, int]:
    """How many runs there are, and how many of them have their routes and their pace and power."""
    runs = db.query(Activity.id).filter(Activity.athlete_id == athlete_id, Activity.activity_type.in_(RUN_TYPES))
    return {
        "activities": db.query(Activity.id).filter(Activity.athlete_id == athlete_id).count(),
        "runs": runs.count(),
        "routes": runs.join(ActivityLocation, ActivityLocation.activity_id == Activity.id).count(),
        "details": runs.join(RunSpeed, RunSpeed.activity_id == Activity.id).join(RunPower, RunPower.activity_id == Activity.id).count(),
    }


def _run(athlete_id: UUID) -> None:
    try:
        with SessionLocal() as db:
            athlete = db.get(Athlete, athlete_id)
            connection = db.query(IntervalsConnection).filter_by(athlete_id=athlete_id, status="active").first()
            if athlete is None or connection is None:
                raise IntervalsActivitySyncError("Intervals.icu isn't connected yet.")
            whose = connection.intervals_athlete_id
            client = client_for(connection)
            days = [str(a.get("start_date_local") or "")[:10] for a in client.list_activities("id,start_date_local,source") if not withheld(a)]
            months = {d[:7] for d in days if d}
            today = datetime.now(timezone.utc).date()
            oldest = date.fromisoformat(min(d for d in days if d)) if months else today
            windows = [w for w in month_windows(oldest, today + timedelta(days=1)) if w[0].isoformat()[:7] in months]
            _note(athlete_id, months_total=len(windows))
            for i, (first, last) in enumerate(reversed(windows)):
                raw = client.get_activities(whose, oldest=first.isoformat(), newest=last.isoformat())
                sync_intervals_activities(db, athlete, first, last, raw_activities=raw)
                db.expire_all()
                _note(athlete_id, months_done=i + 1)
                time.sleep(0.05)

            _note(athlete_id, stage="details")
            stuck = 0
            while stuck < 4:  # Intervals having a bad minute isn't the end of it
                before = progress(db, athlete_id)
                fetch_missing_locations(db, athlete, limit=40, time_budget_s=20)
                fetch_missing_details(db, athlete, limit=40, time_budget_s=20)
                now = progress(db, athlete_id)
                if now["routes"] >= now["runs"] and now["details"] >= now["runs"]:
                    break
                stuck = 0 if (now["routes"], now["details"]) != (before["routes"], before["details"]) else stuck + 1
                time.sleep(1 if not stuck else 15 * stuck)
            _note(athlete_id, stage="races")
            name_places(db, athlete_id)
            fetch_missing_recordings(db, athlete, time_budget_s=60)
            for _ in range(20):  # the weather is a few requests at a time
                if not fetch_missing_weather(db, athlete_id)["saved"]:
                    break
            _note(athlete_id, status="done", stage="done")
    except IntervalsActivitySyncError as exc:
        _note(athlete_id, status="error", error=str(exc))
    except IntervalsAPIError as exc:
        _note(athlete_id, status="error", error="Intervals.icu says you're not connected any more. Connect again and we'll carry on." if exc.status_code in (401, 403) else "Intervals.icu isn't answering at the moment. We'll carry on from here when you try again.")
    except Exception:
        log.exception("import")
        _note(athlete_id, status="error", error="Something went wrong bringing your runs in. Try again and we'll carry on from here.")
