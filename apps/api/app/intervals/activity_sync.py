"""Mapping and synchronization of Intervals.icu activities."""

from calendar import monthrange
from copy import deepcopy
from datetime import date, datetime, timedelta, timezone
from typing import Any
from uuid import UUID

from requests import RequestException
from sqlalchemy.orm import Session

from app.db.models import Activity, Athlete, IntervalsActivityImport, IntervalsConnection
from app.intervals.client import IntervalsAPIError, IntervalsClient
from app.intervals.security import decrypt_api_key

ACTIVITY_SOURCE = "intervals_icu"


class IntervalsActivitySyncError(Exception):
    """A sanitized error safe to return from the API or store as sync metadata."""


def _optional_number(activity: dict[str, Any], field: str) -> float | None:
    value = activity.get(field)
    if value is None:
        return None
    if isinstance(value, bool):
        raise ValueError(f"Intervals activity field {field} must be numeric.")
    try:
        return float(value)
    except (TypeError, ValueError, OverflowError) as exc:
        raise ValueError(f"Intervals activity field {field} must be numeric.") from exc


def _optional_integer(activity: dict[str, Any], field: str) -> int | None:
    value = _optional_number(activity, field)
    if value is None:
        return None
    if not value.is_integer():
        raise ValueError(f"Intervals activity field {field} must be whole seconds.")
    return int(value)


def _started_at(value: Any) -> datetime:
    if not isinstance(value, str):
        raise ValueError("Intervals activity is missing a valid start_date.")
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ValueError("Intervals activity is missing a valid start_date.") from exc
    if parsed.tzinfo is None or parsed.utcoffset() is None:
        raise ValueError("Intervals activity start_date must include a timezone.")
    return parsed.astimezone(timezone.utc)


def withheld(activity: dict[str, Any]) -> bool:
    """Whether it's only a placeholder. Strava doesn't let Intervals pass on what came from there."""
    return isinstance(activity, dict) and ("_note" in activity or (activity.get("source") == "STRAVA" and not activity.get("start_date")))


def map_intervals_activity(activity: dict[str, Any]) -> dict[str, Any]:
    """Map one Intervals activity to Activity fields without mutating its payload."""
    if not isinstance(activity, dict):
        raise ValueError("Intervals activity must be an object.")

    intervals_id = activity.get("id")
    if not isinstance(intervals_id, (str, int)) or isinstance(intervals_id, bool):
        raise ValueError("Intervals activity is missing a valid id.")
    external_id = str(intervals_id)
    if not external_id:
        raise ValueError("Intervals activity is missing a valid id.")

    name = activity.get("name")
    activity_type = activity.get("type")
    if name is not None and not isinstance(name, str):
        raise ValueError("Intervals activity name must be a string.")
    if activity_type is not None and not isinstance(activity_type, str):
        raise ValueError("Intervals activity type must be a string.")

    return {
        "source": ACTIVITY_SOURCE,
        "external_id": external_id,
        "name": name,
        "activity_type": activity_type,
        "started_at": _started_at(activity.get("start_date")),
        "elapsed_time_seconds": _optional_integer(activity, "elapsed_time"),
        "moving_time_seconds": _optional_integer(activity, "moving_time"),
        "distance_meters": _optional_number(activity, "distance"),
        "elevation_gain_meters": _optional_number(activity, "total_elevation_gain"),
        "calories": _optional_number(activity, "calories"),
        "average_heart_rate": _optional_number(activity, "average_heartrate"),
        "maximum_heart_rate": _optional_number(activity, "max_heartrate"),
        "average_power_watts": _optional_number(activity, "icu_average_watts"),
        "maximum_power_watts": None,
        "source_data": deepcopy(activity),
    }


def _date_value(value: date | str) -> date:
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if isinstance(value, str):
        try:
            return date.fromisoformat(value)
        except ValueError as exc:
            raise ValueError("Activity sync dates must use ISO calendar dates.") from exc
    raise ValueError("Activity sync dates must use ISO calendar dates.")


def _month_window_end(start: date, end: date) -> date:
    last_day = date(start.year, start.month, monthrange(start.year, start.month)[1])
    return min(last_day, end)


def _failure_detail(exc: Exception) -> str:
    if isinstance(exc, IntervalsAPIError):
        return f"Intervals.icu request failed with HTTP {exc.status_code}."
    if isinstance(exc, RequestException):
        return "Unable to reach Intervals.icu."
    if isinstance(exc, ValueError):
        return "Intervals.icu returned invalid activity data or credentials."
    return "Activity sync could not be completed."


def _record_failure(db: Session, athlete_id: UUID, sync_at: datetime, detail: str) -> None:
    db.rollback()
    connection = (
        db.query(IntervalsConnection)
        .filter(IntervalsConnection.athlete_id == athlete_id)
        .first()
    )
    if connection is None:
        return
    connection.last_sync_at = sync_at
    connection.last_error = detail
    connection.updated_at = datetime.now(timezone.utc)
    db.commit()


def sync_intervals_activities(
    db: Session,
    athlete: Athlete,
    oldest: date | str,
    newest: date | str,
    import_state_id: UUID | None = None,
    raw_activities: list[dict[str, Any]] | None = None,
) -> dict[str, int]:
    """Fetch and atomically upsert one requested activity date window.

    ``raw_activities`` lets a caller that already fetched the window pass it in.
    """
    oldest_date = _date_value(oldest)
    newest_date = _date_value(newest)
    if newest_date < oldest_date:
        raise ValueError("The newest activity date must not precede the oldest date.")

    sync_started_at = datetime.now(timezone.utc)
    athlete_id = athlete.id
    connection = (
        db.query(IntervalsConnection)
        .filter(
            IntervalsConnection.athlete_id == athlete_id,
            IntervalsConnection.status == "active",
        )
        .first()
    )
    if connection is None:
        raise IntervalsActivitySyncError("No active Intervals.icu connection is configured.")

    intervals_athlete_id = connection.intervals_athlete_id
    encrypted_api_key, connection_kind = connection.encrypted_api_key, connection.kind
    import_state = None
    if import_state_id is not None:
        import_state = (
            db.query(IntervalsActivityImport)
            .filter(
                IntervalsActivityImport.id == import_state_id,
                IntervalsActivityImport.athlete_id == athlete_id,
                IntervalsActivityImport.source == ACTIVITY_SOURCE,
            )
            .with_for_update()
            .first()
        )
        if import_state is None:
            raise IntervalsActivitySyncError("Historical import state was not found for this athlete.")
        if (
            import_state.status == "completed"
            or import_state.next_window_start != oldest_date
            or _month_window_end(oldest_date, import_state.end_date) != newest_date
        ):
            raise IntervalsActivitySyncError("Requested window does not match the saved import cursor.")
    else:
        db.rollback()

    try:
        if raw_activities is None:
            api_key = decrypt_api_key(encrypted_api_key)
            raw_activities = IntervalsClient(api_key, kind=connection_kind).get_activities(
                intervals_athlete_id,
                oldest=oldest_date.isoformat(),
                newest=newest_date.isoformat(),
            )
        mapped_activities = [map_intervals_activity(item) for item in raw_activities if not withheld(item)]
    except Exception as exc:
        detail = _failure_detail(exc)
        _record_failure(db, athlete_id, sync_started_at, detail)
        raise IntervalsActivitySyncError(detail) from None

    # If an upstream page repeats an ID, apply the last copy only once.
    unique_activities = {item["external_id"]: item for item in mapped_activities}
    try:
        external_ids = list(unique_activities)
        existing = {}
        if external_ids:
            existing = {
                row.external_id: row
                for row in db.query(Activity)
                .filter(
                    Activity.athlete_id == athlete_id,
                    Activity.source == ACTIVITY_SOURCE,
                    Activity.external_id.in_(external_ids),
                )
                .all()
            }

        inserted_count = 0
        updated_count = 0
        for external_id, values in unique_activities.items():
            row = existing.get(external_id)
            if row is None:
                db.add(
                    Activity(
                        athlete_id=athlete_id,
                        **values,
                        created_at=sync_started_at,
                        updated_at=sync_started_at,
                    )
                )
                inserted_count += 1
            else:
                for field, value in values.items():
                    setattr(row, field, value)
                row.updated_at = sync_started_at
                updated_count += 1

        successful_at = datetime.now(timezone.utc)
        connection = (
            db.query(IntervalsConnection)
            .filter(
                IntervalsConnection.athlete_id == athlete_id,
                IntervalsConnection.status == "active",
            )
            .with_for_update()
            .first()
        )
        if connection is None:
            raise RuntimeError("Intervals connection was removed during sync.")
        connection.last_sync_at = successful_at
        connection.last_successful_sync_at = successful_at
        connection.last_error = None
        connection.updated_at = successful_at
        if import_state is not None:
            next_window_start = newest_date + timedelta(days=1)
            import_state.next_window_start = next_window_start
            import_state.completed_windows += 1
            import_state.activities_fetched += len(unique_activities)
            import_state.activities_inserted += inserted_count
            import_state.activities_updated += updated_count
            import_state.status = (
                "completed" if next_window_start > import_state.end_date else "in_progress"
            )
            import_state.last_error = None
            import_state.updated_at = successful_at
        db.commit()
        return {
            "synced_count": len(unique_activities),
            "inserted_count": inserted_count,
            "updated_count": updated_count,
        }
    except Exception:
        detail = "Activity sync could not be completed."
        _record_failure(db, athlete_id, datetime.now(timezone.utc), detail)
        raise IntervalsActivitySyncError(detail) from None
