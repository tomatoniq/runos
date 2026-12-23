from calendar import monthrange
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.auth.dependencies import get_current_user
from app.db.models import Activity, Athlete, AthleteMembership, IntervalsConnection, PlaceName, User
from app.db.session import get_db
from app.intervals.activity_sync import IntervalsActivitySyncError, sync_intervals_activities
from app.wrapped.locations import fetch_missing_locations
from app.wrapped.resync import is_running, resync_status, start_resync
from app.wrapped.service import build_wrapped, load_year_activities, run_years

router = APIRouter(prefix="/wrapped", tags=["wrapped"])

# Don't hit Intervals.icu again if we synced this recently.
REFRESH_COOLDOWN = timedelta(minutes=10)
# Re-fetch a few days before the newest stored activity to pick up late edits.
REFRESH_OVERLAP = timedelta(days=3)


def _current_athlete(db: Session, user: User) -> Athlete:
    membership = (
        db.query(AthleteMembership)
        .filter(AthleteMembership.user_id == user.id, AthleteMembership.status == "active")
        .first()
    )
    if membership is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No athlete profile.")
    return membership.athlete


@router.get("/years")
def years(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    athlete = _current_athlete(db, user)
    return {"display_name": athlete.display_name, "years": run_years(db, athlete.id)}


@router.post("/resync")
def resync(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Start a full resync of every activity from Intervals.icu (runs in the background)."""
    return start_resync(_current_athlete(db, user).id)


@router.get("/resync")
def resync_progress(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return resync_status(_current_athlete(db, user).id) or {"status": "idle"}


@router.get("/{year}")
def wrapped(year: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if not 2000 <= year <= 2100:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid year.")
    athlete = _current_athlete(db, user)
    runs, other, latest = load_year_activities(db, athlete.id, year)
    place_names = [
        (p.lat, p.lng, p.name) for p in db.query(PlaceName).filter(PlaceName.athlete_id == athlete.id)
    ]
    payload = build_wrapped(year, runs, other, latest, place_names)
    payload["display_name"] = athlete.display_name
    return payload


@router.post("/refresh")
def refresh(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Pull any activities newer than what's stored from Intervals.icu."""
    athlete = _current_athlete(db, user)
    athlete_id = athlete.id
    connection = (
        db.query(IntervalsConnection)
        .filter(IntervalsConnection.athlete_id == athlete_id, IntervalsConnection.status == "active")
        .first()
    )
    if connection is None:
        return {"status": "not_connected", "inserted": 0, "updated": 0}
    if is_running(athlete_id):
        return {"status": "resyncing", "inserted": 0, "updated": 0}

    now = datetime.now(timezone.utc)
    last = connection.last_successful_sync_at
    if last is not None and now - last < REFRESH_COOLDOWN:
        return {"status": "fresh", "inserted": 0, "updated": 0, "locations": _locate(db, athlete)}

    latest = db.query(func.max(Activity.started_at)).filter(Activity.athlete_id == athlete_id).scalar()
    oldest = (latest - REFRESH_OVERLAP).date() if latest else date(now.year, 1, 1)
    newest = now.date() + timedelta(days=1)  # Intervals dates are local; cover "today" everywhere.

    inserted = updated = 0
    window_start = oldest
    try:
        while window_start <= newest:
            month_end = date(
                window_start.year,
                window_start.month,
                monthrange(window_start.year, window_start.month)[1],
            )
            window_end = min(month_end, newest)
            result = sync_intervals_activities(db, athlete, window_start, window_end)
            inserted += result.get("inserted_count", 0)
            updated += result.get("updated_count", 0)
            window_start = window_end + timedelta(days=1)
    except IntervalsActivitySyncError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=str(exc)) from None

    return {"status": "synced", "inserted": inserted, "updated": updated, "locations": _locate(db, athlete)}


def _locate(db: Session, athlete: Athlete) -> dict[str, int] | None:
    """Best effort: a failure here shouldn't fail the refresh."""
    try:
        return fetch_missing_locations(db, athlete)
    except Exception:
        db.rollback()
        return None
