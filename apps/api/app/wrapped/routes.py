from calendar import monthrange
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.auth.dependencies import get_current_user
from app.db.models import Activity, Athlete, AthleteMembership, CityWater, IntervalsConnection, PlaceName, User, WrappedShare
from app.db.session import get_db
from app.intervals.activity_sync import IntervalsActivitySyncError, sync_intervals_activities
from app.wrapped.locations import fetch_missing_locations
from app.wrapped.water import start_water_fetch, water_near
from app.wrapped.share import get_share, public_payload, save_share
from app.wrapped.resync import is_running, resync_status, start_resync
from app.wrapped.service import (
    build_places,
    build_wrapped,
    city_routes,
    infer_missing_locations,
    load_tracks,
    load_year_activities,
    place_labeller,
    run_years,
)
from app.wrapped.ground import MAX_CITIES as MAX_GROUND_CITIES, MIN_RUNS as MIN_GROUND_RUNS, ground_summary
from app.wrapped.intensity import fetch_missing_powers, fetch_missing_speeds, load_intensity
from app.wrapped.weather import fetch_missing_weather, load_weather, weather_summary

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


def _year_payload(db: Session, athlete: Athlete, year: int) -> dict:
    runs, other, latest = load_year_activities(db, athlete.id, year)
    place_names = [
        (p.lat, p.lng, p.name) for p in db.query(PlaceName).filter(PlaceName.athlete_id == athlete.id)
    ]
    payload = build_wrapped(year, runs, other, latest, place_names)
    payload["display_name"] = athlete.display_name
    payload["intensity"] = load_intensity(db, year, runs)
    located = infer_missing_locations(runs)
    # The slides themselves load with the routes; this says whether to expect them.
    payload["ground"] = (
        sum(r.local.year == year and r.lat is not None and not r.location_inferred for r in located) >= MIN_GROUND_RUNS
    )
    payload["weather"] = weather_summary(
        [r for r in located if r.local.year == year],
        load_weather(db, athlete.id),
        place_labeller(located, place_names),
    )
    return payload


def _year_routes(db: Session, athlete: Athlete, year: int) -> tuple[dict, list[tuple[float, float]]]:
    """The maps' data, and the points whose water or city centre isn't stored yet."""
    runs, _, _ = load_year_activities(db, athlete.id, year)
    tracks = load_tracks(db, athlete.id)
    cities = city_routes(year, runs, tracks)
    stored = db.query(CityWater).all()
    missing = []

    def water_at(point: tuple[float, float]) -> dict | None:
        water = water_near(stored, *point)
        if water is None or "centre" not in water.data:
            missing.append(point)
        return water.data if water else None

    for city in cities:
        city["water"] = water_at(city.pop("centre"))
    ground = ground_summary(year, runs, tracks)
    if ground:
        # Places on the ground maps that have no heatmap of their own.
        places = build_places([r for r in infer_missing_locations(runs) if r.local.year == year])
        shown = {c["place"] for c in ground["explored"][:MAX_GROUND_CITIES] + ground["favourites"]} - {c["place"] for c in cities}
        ground["water"] = [
            {"place": i, "water": water_at((places[i]["lat"], places[i]["lng"]))} for i in sorted(shown)
        ]
    return {"cities": cities, "ground": ground}, missing


# ---------- Shared links (public: no login, read only) ----------


def _shared(token: str, response: Response, db: Session = Depends(get_db)) -> WrappedShare:
    share = db.query(WrappedShare).filter(WrappedShare.token == token).first()
    if share is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="This link isn't active.")
    response.headers["Cache-Control"] = "no-store"  # so turning a link off takes effect at once
    return share


@router.get("/shared/{token}")
def shared_wrapped(share: WrappedShare = Depends(_shared), db: Session = Depends(get_db)):
    athlete = db.get(Athlete, share.athlete_id)
    return public_payload(_year_payload(db, athlete, share.year), share.include_maps)


@router.get("/shared/{token}/routes")
def shared_routes(share: WrappedShare = Depends(_shared), db: Session = Depends(get_db)):
    if not share.include_maps:
        return {"cities": [], "ground": None}
    return _year_routes(db, db.get(Athlete, share.athlete_id), share.year)[0]


class ShareSettings(BaseModel):
    include_maps: bool = False


def _share_info(share: WrappedShare | None) -> dict:
    return {"share": {"token": share.token, "include_maps": share.include_maps} if share else None}


@router.get("/{year}/share")
def share_status(year: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return _share_info(get_share(db, _current_athlete(db, user).id, year))


@router.put("/{year}/share")
def share_year(
    year: int, settings: ShareSettings, db: Session = Depends(get_db), user: User = Depends(get_current_user)
):
    athlete = _current_athlete(db, user)
    if year not in run_years(db, athlete.id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No runs that year.")
    return _share_info(save_share(db, athlete.id, year, settings.include_maps))


@router.delete("/{year}/share")
def stop_sharing(year: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    share = get_share(db, _current_athlete(db, user).id, year)
    if share:
        db.delete(share)
        db.commit()
    return _share_info(None)


# ---------- The athlete's own pages ----------


@router.get("/{year}")
def wrapped(year: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    if not 2000 <= year <= 2100:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid year.")
    return _year_payload(db, _current_athlete(db, user), year)


@router.get("/{year}/routes")
def routes(year: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Route lines for each top city's heatmap (loaded separately: it's the bulky part)."""
    athlete = _current_athlete(db, user)
    result, missing = _year_routes(db, athlete, year)
    if missing:
        start_water_fetch(athlete.id, missing)  # ready for the next visit
    return result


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
        located = fetch_missing_locations(db, athlete)
        fetch_missing_weather(db, athlete.id)  # needs the location
        fetch_missing_speeds(db, athlete)
        fetch_missing_powers(db, athlete)
        return located
    except Exception:
        db.rollback()
        return None
