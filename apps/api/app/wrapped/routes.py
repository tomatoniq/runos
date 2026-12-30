import hashlib
from calendar import monthrange
from collections import OrderedDict
from datetime import date, datetime, timedelta, timezone
from threading import Lock
from uuid import UUID

import requests
from fastapi import APIRouter, Depends, HTTPException, Response, status
from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.auth.dependencies import get_current_user
from app.db.models import Activity, Athlete, AthleteMembership, CityWater, IntervalsConnection, PlaceName, RaceRecording, RunTerrain, User, WrappedShare
from app.db.session import get_db
from app.intervals.activity_sync import IntervalsActivitySyncError, sync_intervals_activities
from app.wrapped.locations import fetch_missing_locations
from app.wrapped.water import start_water_fetch, water_near
from app.wrapped.share import get_share, hidden_parts, public_payload, save_share, without_heart_rate
from app.welcome import garmin, importing
from app.wrapped.resync import is_running, resync_status, start_resync
from app.wrapped.service import (
    Run,
    build_wrapped,
    city_routes,
    infer_missing_locations,
    load_tracks,
    load_year_activities,
    place_labeller,
    run_years,
)
from app.wrapped.ground import new_ground
from app.wrapped.terrain import biggest_trail_run, load_scene, scene_without_heart_rate, shared_scene
from app.intervals.client import IntervalsAPIError
from app.wrapped.best_race import fetch_missing_recordings, load_best_race, load_recording
from app.wrapped.intensity import fetch_missing_powers, fetch_missing_speeds, load_intensity
from app.wrapped.weather import condition, fetch_missing_weather, load_weather, weather_summary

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
    payload["best_race"] = load_best_race(db, year, runs)
    payload["trail"] = biggest_trail_run(runs, year)
    payload["replays"] = True  # whether runs can be replayed along their route
    located = infer_missing_locations(runs)
    weather = load_weather(db, athlete.id)
    for race in payload["races"]:
        w = weather.get(race["id"])
        race["start_temp_c"] = round(w["start_temp_c"]) if w and w["start_temp_c"] is not None else None
        race["weather"] = condition(w) if w else None
    payload["weather"] = weather_summary(
        [r for r in located if r.local.year == year],
        weather,
        place_labeller(located, place_names),
    )
    return payload


# The slow part of the maps (seconds), kept until the runs or their routes change.
_kept: OrderedDict[tuple[int, str], tuple[list[dict], dict]] = OrderedDict()
_kept_lock = Lock()
MAX_KEPT = 24


def _routes_and_new_ground(year: int, runs: list[Run], tracks: dict[str, str]) -> tuple[list[dict], dict]:
    key = (year, hashlib.sha256(repr((runs, sorted(tracks.items()))).encode()).hexdigest())
    with _kept_lock:  # one at a time: the second visitor waits for the first's answer
        if key not in _kept:
            _kept[key] = city_routes(year, runs, tracks), new_ground(year, runs, tracks)
            while len(_kept) > MAX_KEPT:
                _kept.popitem(last=False)
        _kept.move_to_end(key)
        return _kept[key]


def _year_routes(db: Session, athlete: Athlete, year: int) -> tuple[dict, list[tuple[float, float]]]:
    """The maps' data, and the points whose water or city centre isn't stored yet."""
    runs, _, _ = load_year_activities(db, athlete.id, year)
    tracks = load_tracks(db, athlete.id)
    found, fresh = _routes_and_new_ground(year, runs, tracks)
    cities = [dict(city) for city in found]  # what's kept must stay as it is
    stored = db.query(CityWater).all()
    missing = []

    def water_at(point: tuple[float, float]) -> dict | None:
        water = water_near(stored, *point)
        if water is None or "centre" not in water.data:
            missing.append(point)
        return water.data if water else None

    for city in cities:
        city["new_ground"] = fresh["places"].get(city["place"])
        city["water"] = water_at(city.pop("centre"))
    return {"cities": cities, "new_ground": {"km": fresh["km"], "previous_km": fresh["previous_km"]}}, missing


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
    payload = public_payload(_year_payload(db, athlete, share.year), share.hidden)
    payload.pop("trail", None)  # on trial: its owner only
    if payload["replays"]:
        # Links only play what's already stored, so these are the ones to offer.
        ids = [UUID(r["id"]) for r in payload["runs"]]
        payload["replayable"] = [
            str(i) for i, data in db.query(RaceRecording.activity_id, RaceRecording.data).filter(RaceRecording.activity_id.in_(ids)) if data
        ]
        races = [UUID(r["id"]) for r in payload["races"]]
        payload["scenes"] = [str(i) for i, has in db.query(RunTerrain.activity_id, RunTerrain.data["kind"].as_string()).filter(RunTerrain.activity_id.in_(races)) if has]
    return payload


@router.get("/shared/{token}/routes")
def shared_routes(share: WrappedShare = Depends(_shared), db: Session = Depends(get_db)):
    gone = hidden_parts(share.hidden)
    if "maps" in gone:
        return {"cities": [], "new_ground": None}
    result = _year_routes(db, db.get(Athlete, share.athlete_id), share.year)[0]
    if "races" in gone:
        result["cities"] = [{**c, "routes": [{**r, "race": None} for r in c["routes"]]} for c in result["cities"]]
    return result


@router.get("/shared/{token}/runs/{activity_id}/recording")
def shared_recording(activity_id: UUID, share: WrappedShare = Depends(_shared), db: Session = Depends(get_db)):
    """Only that year's, and only what's already stored: strangers don't get to call Intervals."""
    gone = hidden_parts(share.hidden)
    found = None if "replays" in gone else load_recording(db, share.athlete_id, activity_id, year=share.year, fetch=False)
    if found is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No recording.")
    if "races" in gone:
        found["vdot"] = None
    return without_heart_rate(found) if "heart_rate" in gone else found


@router.get("/shared/{token}/runs/{activity_id}/scene")
def shared_race_scene(activity_id: UUID, share: WrappedShare = Depends(_shared), db: Session = Depends(get_db)):
    """A race in 3D, if its map is already stored: strangers don't get to have one put together."""
    gone = hidden_parts(share.hidden)
    found = None if {"replays", "races"} & set(gone) else shared_scene(db, share.athlete_id, activity_id, share.year)
    if found is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nothing to show.")
    return scene_without_heart_rate(found) if "heart_rate" in gone else found


@router.get("/runs/{activity_id}/recording")
def recording(activity_id: UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """A run's route with its time and heart rate along the way, for replaying."""
    try:
        found = load_recording(db, _current_athlete(db, user).id, activity_id)
    except IntervalsAPIError:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="Couldn't reach Intervals.icu.") from None
    if found is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="No recording.")
    return found


@router.get("/runs/{activity_id}/scene")
def scene(activity_id: UUID, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """What a run went through, and the run through it, for showing in 3D."""
    try:
        found = load_scene(db, _current_athlete(db, user), activity_id)
    except (IntervalsAPIError, requests.RequestException, ValueError):
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="Couldn't get the map just now.") from None
    if found is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Nothing to show.")
    return found


class ShareSettings(BaseModel):
    hidden: list[str] = ["maps", "replays"]


def _share_info(share: WrappedShare | None) -> dict:
    return {"share": {"token": share.token, "hidden": share.hidden} if share else None}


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
    return _share_info(save_share(db, athlete.id, year, settings.hidden))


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
        if garmin.has_any(db, athlete_id):
            garmin.finish(athlete_id)  # anything still to be worked out
            return {"status": "own_file", "inserted": 0, "updated": 0}
        return {"status": "not_connected", "inserted": 0, "updated": 0}
    if is_running(athlete_id) or importing.is_running(athlete_id):
        return {"status": "resyncing", "inserted": 0, "updated": 0}

    if connection.kind == "oauth":
        importing.catch_up(athlete_id)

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
        fetch_missing_recordings(db, athlete)
        return located
    except Exception:
        db.rollback()
        return None
