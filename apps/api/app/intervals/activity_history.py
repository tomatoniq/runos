"""Resumable bounded-period historical activity import."""

from calendar import monthrange
from datetime import date, datetime, timedelta, timezone

from sqlalchemy.orm import Session

from app.db.models import Athlete, IntervalsActivityImport
from app.intervals.activity_sync import (
    ACTIVITY_SOURCE,
    IntervalsActivitySyncError,
    sync_intervals_activities,
)

HISTORY_IMPORT_START_DATE = date(2023, 1, 1)
HISTORY_IMPORT_END_DATE = date(2026, 10, 1)


class IntervalsActivityHistoryImportError(Exception):
    """Sanitized historical import configuration or persistence error."""


def _window_end(start: date, end: date) -> date:
    month_end = date(start.year, start.month, monthrange(start.year, start.month)[1])
    return min(month_end, end)


def _progress(
    state: IntervalsActivityImport,
    current_window: dict[str, str] | None = None,
) -> dict:
    return {
        "start_date": state.start_date.isoformat(),
        "end_date": state.end_date.isoformat(),
        "current_window": current_window,
        "completed_windows": state.completed_windows,
        "activities_fetched": state.activities_fetched,
        "activities_inserted": state.activities_inserted,
        "activities_updated": state.activities_updated,
        "failures": state.failures,
        "status": state.status,
        "last_error": state.last_error,
    }


def import_intervals_activity_history(db: Session, athlete: Athlete) -> dict:
    """Import the configured date period in independently committed calendar months.

    A successful window advances its persistent cursor in the same transaction as
    the existing activity upserts. A failed window leaves that cursor unchanged.
    """
    athlete_id = athlete.id
    state = (
        db.query(IntervalsActivityImport)
        .filter(
            IntervalsActivityImport.athlete_id == athlete_id,
            IntervalsActivityImport.source == ACTIVITY_SOURCE,
        )
        .first()
    )
    now = datetime.now(timezone.utc)

    if state is None:
        state = IntervalsActivityImport(
            athlete_id=athlete_id,
            source=ACTIVITY_SOURCE,
            start_date=HISTORY_IMPORT_START_DATE,
            end_date=HISTORY_IMPORT_END_DATE,
            next_window_start=HISTORY_IMPORT_START_DATE,
            status="in_progress",
            completed_windows=0,
            activities_fetched=0,
            activities_inserted=0,
            activities_updated=0,
            failures=0,
            last_error=None,
            created_at=now,
            updated_at=now,
        )
        db.add(state)
        db.commit()
    elif (
        state.start_date != HISTORY_IMPORT_START_DATE
        or state.end_date != HISTORY_IMPORT_END_DATE
    ):
        raise IntervalsActivityHistoryImportError(
            "Saved historical import bounds do not match the configured period."
        )

    if state.status == "completed":
        return _progress(state)

    if state.status == "failed":
        state.status = "in_progress"
        state.last_error = None
        state.updated_at = datetime.now(timezone.utc)
        db.commit()

    while True:
        state = (
            db.query(IntervalsActivityImport)
            .filter(
                IntervalsActivityImport.athlete_id == athlete_id,
                IntervalsActivityImport.source == ACTIVITY_SOURCE,
            )
            .with_for_update()
            .one()
        )
        window_start = state.next_window_start
        if window_start > state.end_date:
            state.status = "completed"
            state.last_error = None
            state.updated_at = datetime.now(timezone.utc)
            db.commit()
            return _progress(state)

        window_end = _window_end(window_start, state.end_date)
        current_window = {
            "oldest": window_start.isoformat(),
            "newest": window_end.isoformat(),
        }

        try:
            sync_intervals_activities(
                db,
                athlete,
                window_start,
                window_end,
                import_state_id=state.id,
            )
        except IntervalsActivitySyncError as exc:
            # The sync function may have rolled back its window and committed only
            # connection failure metadata. Reload the checkpoint before updating it.
            db.rollback()
            state = (
                db.query(IntervalsActivityImport)
                .filter(
                    IntervalsActivityImport.athlete_id == athlete_id,
                    IntervalsActivityImport.source == ACTIVITY_SOURCE,
                )
                .with_for_update()
                .one()
            )
            if state.next_window_start != window_start:
                # Another importer completed this window while this call was failing.
                continue
            state.failures += 1
            state.status = "failed"
            state.last_error = str(exc)
            state.updated_at = datetime.now(timezone.utc)
            db.commit()
            return _progress(state, current_window)
        except Exception:
            detail = "Historical activity import could not be completed."
            db.rollback()
            state = (
                db.query(IntervalsActivityImport)
                .filter(
                    IntervalsActivityImport.athlete_id == athlete_id,
                    IntervalsActivityImport.source == ACTIVITY_SOURCE,
                )
                .with_for_update()
                .one()
            )
            if state.next_window_start != window_start:
                continue
            state.failures += 1
            state.status = "failed"
            state.last_error = detail
            state.updated_at = datetime.now(timezone.utc)
            db.commit()
            return _progress(state, current_window)

        # sync_intervals_activities committed this window and its cursor atomically.
