"""Full resync of an athlete's activities from Intervals.icu, run in the background.

Every month from the first stored activity to today is fetched again and upserted,
so edits to old activities (names, race flags, distances) are picked up. Activities
deleted in Intervals are removed here too, with two safeguards:

* nothing is deleted unless every month synced successfully, and
* a month where Intervals returned nothing but we have activities is left alone
  (more likely an upstream glitch than a month of deletions).

Stored locations are kept (including manual corrections); new activities get located.

Progress lives in memory, which is fine for this single-process, single-user app.
"""

from __future__ import annotations

import threading
import time
from calendar import monthrange
from datetime import date, datetime, timedelta, timezone
from typing import Any, Iterable
from uuid import UUID

from sqlalchemy import func

from app.db.models import Activity, Athlete, IntervalsConnection
from app.db.session import SessionLocal
from app.intervals.activity_sync import (
    ACTIVITY_SOURCE,
    IntervalsActivitySyncError,
    map_intervals_activity,
    sync_intervals_activities,
)
from app.intervals.client import IntervalsClient
from app.intervals.security import decrypt_api_key
from app.wrapped.locations import fetch_missing_locations

_jobs: dict[UUID, dict[str, Any]] = {}
_lock = threading.Lock()


def month_windows(oldest: date, newest: date) -> list[tuple[date, date]]:
    windows = []
    start = date(oldest.year, oldest.month, 1)
    while start <= newest:
        end = min(date(start.year, start.month, monthrange(start.year, start.month)[1]), newest)
        windows.append((start, end))
        start = end + timedelta(days=1)
    return windows


def deletion_candidates(
    local: Iterable[tuple[Any, str, str]],
    returned_ids: set[str],
    returned_per_month: dict[str, int],
    oldest: date,
    newest: date,
) -> list[Any]:
    """Local activities Intervals no longer has.

    ``local`` holds (row id, external id, local start date "YYYY-MM-DD").
    ``returned_per_month`` counts what Intervals returned per "YYYY-MM".
    """
    doomed = []
    for row_id, external_id, local_day in local:
        if external_id in returned_ids:
            continue
        if not (oldest.isoformat() <= local_day <= newest.isoformat()):
            continue
        if returned_per_month.get(local_day[:7], 0) == 0:
            continue  # Intervals sent nothing for this month: don't trust it with deletions
        doomed.append(row_id)
    return doomed


def _fingerprint(row: Activity) -> tuple:
    """The parts of an activity people actually edit in Intervals."""
    data = row.source_data or {}
    return (
        row.name,
        row.activity_type,
        round(row.distance_meters or 0),
        row.moving_time_seconds,
        row.elapsed_time_seconds,
        bool(data.get("race")) or data.get("sub_type") == "RACE",
        data.get("description"),
    )


def count_changes(before: dict[str, tuple], after: dict[str, tuple]) -> tuple[int, int]:
    """(activities with any edit, activities whose name changed) between two snapshots."""
    changed = renamed = 0
    for key, old in before.items():
        new = after.get(key)
        if new is None or new == old:
            continue
        changed += 1
        if new[0] != old[0]:
            renamed += 1
    return changed, renamed


def resync_status(athlete_id: UUID) -> dict[str, Any] | None:
    with _lock:
        job = _jobs.get(athlete_id)
        return dict(job) if job else None


def is_running(athlete_id: UUID) -> bool:
    status = resync_status(athlete_id)
    return bool(status and status["status"] == "running")


def start_resync(athlete_id: UUID) -> dict[str, Any]:
    with _lock:
        job = _jobs.get(athlete_id)
        if job and job["status"] == "running":
            return dict(job)
        _jobs[athlete_id] = job = {
            "status": "running",
            "stage": "starting",
            "months_done": 0,
            "months_total": 0,
            "inserted": 0,
            "updated": 0,
            "changed": 0,
            "renamed": 0,
            "deleted": 0,
            "located": 0,
            "error": None,
            "started_at": datetime.now(timezone.utc).isoformat(),
            "finished_at": None,
        }
    threading.Thread(target=_run, args=(athlete_id,), daemon=True).start()
    return dict(job)


def _update(athlete_id: UUID, **changes: Any) -> None:
    with _lock:
        _jobs[athlete_id].update(changes)


def _local_day(activity: Activity) -> str:
    raw = (activity.source_data or {}).get("start_date_local")
    if isinstance(raw, str) and len(raw) >= 10:
        return raw[:10]
    return activity.started_at.date().isoformat()


def _run(athlete_id: UUID) -> None:
    try:
        with SessionLocal() as db:
            athlete = db.get(Athlete, athlete_id)
            connection = (
                db.query(IntervalsConnection)
                .filter(IntervalsConnection.athlete_id == athlete_id, IntervalsConnection.status == "active")
                .first()
            )
            if athlete is None or connection is None:
                raise IntervalsActivitySyncError("You haven't connected Intervals.icu yet. You can do that in your account.")
            client = IntervalsClient(decrypt_api_key(connection.encrypted_api_key))
            intervals_athlete_id = connection.intervals_athlete_id

            earliest = db.query(func.min(Activity.started_at)).filter(Activity.athlete_id == athlete_id).scalar()
            today = datetime.now(timezone.utc).date()
            oldest = (earliest.date() - timedelta(days=1)) if earliest else date(today.year, 1, 1)
            newest = today + timedelta(days=1)  # Intervals dates are local; cover "today" everywhere
            windows = month_windows(oldest, newest)
            _update(athlete_id, stage="syncing", months_total=len(windows))

            returned_ids: set[str] = set()
            returned_per_month: dict[str, int] = {}
            inserted = updated = changed = renamed = 0

            def snapshot(ids: list[str]) -> dict[str, tuple]:
                if not ids:
                    return {}
                rows = db.query(Activity).filter(
                    Activity.athlete_id == athlete_id,
                    Activity.source == ACTIVITY_SOURCE,
                    Activity.external_id.in_(ids),
                )
                return {row.external_id: _fingerprint(row) for row in rows}

            for i, (start, end) in enumerate(windows):
                raw = client.get_activities(intervals_athlete_id, oldest=start.isoformat(), newest=end.isoformat())
                window_ids = []
                for item in raw:
                    window_ids.append(map_intervals_activity(item)["external_id"])
                    returned_ids.add(window_ids[-1])
                    day = str(item.get("start_date_local") or "")[:7] or start.isoformat()[:7]
                    returned_per_month[day] = returned_per_month.get(day, 0) + 1
                before = snapshot(window_ids)
                result = sync_intervals_activities(db, athlete, start, end, raw_activities=raw)
                db.expire_all()
                window_changed, window_renamed = count_changes(before, snapshot(window_ids))
                inserted += result.get("inserted_count", 0)
                updated += result.get("updated_count", 0)
                changed += window_changed
                renamed += window_renamed
                _update(
                    athlete_id,
                    months_done=i + 1,
                    inserted=inserted,
                    updated=updated,
                    changed=changed,
                    renamed=renamed,
                )
                time.sleep(0.05)

            _update(athlete_id, stage="cleaning up")
            local = [
                (row.id, row.external_id, _local_day(row))
                for row in db.query(Activity).filter(
                    Activity.athlete_id == athlete_id, Activity.source == ACTIVITY_SOURCE
                )
            ]
            doomed = deletion_candidates(local, returned_ids, returned_per_month, oldest, newest)
            if doomed:
                db.query(Activity).filter(Activity.id.in_(doomed)).delete(synchronize_session=False)
                db.commit()
            _update(athlete_id, deleted=len(doomed), stage="locating new runs")

            located = fetch_missing_locations(db, athlete, limit=300, time_budget_s=180)["fetched"]
            _update(
                athlete_id,
                located=located,
                status="done",
                stage="done",
                finished_at=datetime.now(timezone.utc).isoformat(),
            )
    except IntervalsActivitySyncError as exc:
        _update(athlete_id, status="error", error=str(exc), finished_at=datetime.now(timezone.utc).isoformat())
    except Exception:
        stage = (resync_status(athlete_id) or {}).get("stage")
        detail = (
            "The resync failed while syncing. Nothing was deleted; try again in a minute."
            if stage in ("starting", "syncing")
            else "The resync finished syncing but failed afterwards; try again in a minute."
        )
        _update(athlete_id, status="error", error=detail, finished_at=datetime.now(timezone.utc).isoformat())
