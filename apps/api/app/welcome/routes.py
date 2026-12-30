"""Setting up: what a new person has done so far, and what each step needs to know."""

from __future__ import annotations

import time
from collections import Counter
from datetime import date, datetime, timezone
from statistics import median
from typing import Any, Literal
from uuid import UUID

import requests
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.auth.dependencies import get_current_user
from app.db.models import Activity, AthleteSettings, IntervalsConnection, PowerThreshold, User
from app.db.session import get_db
from app.intervals import oauth
from app.intervals.activity_sync import withheld
from app.intervals.client import IntervalsAPIError, SITE_URL
from app.intervals.routes import _current_athlete
from app.intervals.service import client_for
from app.welcome import garmin, importing
from app.wrapped.intensity import threshold_speed
from app.wrapped.service import RACE_CATEGORIES, RUN_TYPES, Run, load_year_activities, race_category

router = APIRouter(prefix="/welcome", tags=["welcome"])

ALWAYS = date(2000, 1, 1)  # an FTP set here holds for every run
FIELDS = "id,name,type,start_date_local,source,race,sub_type"
MAYBES = 12
RACE_WORDS = ("race", "marathon", "parkrun", "fun run", "grand prix", "championship", "memorial", "забіг", "марафон", "десятка", "пробіг")
SOURCES = {"GARMIN_CONNECT": "Garmin", "COROS": "COROS", "POLAR": "Polar", "SUUNTO": "Suunto", "WAHOO": "Wahoo", "ZEPP": "Amazfit", "HUAWEI": "Huawei", "UPLOAD": "Uploaded files", "STRAVA": "Strava", "OAUTH_CLIENT": "Another app"}


def _settings(db: Session, athlete_id: UUID) -> AthleteSettings:
    found = db.get(AthleteSettings, athlete_id)
    if found is None:
        found = AthleteSettings(athlete_id=athlete_id)
        db.add(found)
    return found


def _connection(db: Session, athlete_id: UUID) -> IntervalsConnection | None:
    return db.query(IntervalsConnection).filter_by(athlete_id=athlete_id, status="active").first()


def _runs(db: Session, athlete_id: UUID) -> list[Run]:
    return load_year_activities(db, athlete_id, datetime.now(timezone.utc).year)[0]


@router.get("")
def state(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    athlete = _current_athlete(db, user)
    connection = _connection(db, athlete.id)
    settings = db.get(AthleteSettings, athlete.id)
    done = importing.progress(db, athlete.id)
    job = importing.job_of(athlete.id)
    # A restart in the middle: carry on.
    if connection and connection.kind == "oauth" and job is None and done["runs"] and (done["routes"] < done["runs"] or done["details"] < done["runs"]):
        job = importing.start(athlete.id)
    return {
        "name": athlete.display_name,
        "timezone": athlete.timezone,
        "connect": {"open": oauth.configured(), "connected": connection is not None},
        "own_file": garmin.has_any(db, athlete.id),
        "import": job,
        "progress": done,
        "finished": bool(settings and settings.welcomed_at),
    }


# What Intervals had when last asked, and when that last changed, by athlete: to tell whether more is still arriving there.
_seen: dict[UUID, dict[str, Any]] = {}
ASK_EVERY_S = 8


def _ask(db: Session, athlete_id: UUID) -> list[dict[str, Any]]:
    connection = _connection(db, athlete_id)
    if connection is None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Intervals.icu isn't connected yet.")
    try:
        return client_for(connection).list_activities(FIELDS)
    except IntervalsAPIError as exc:
        if exc.status_code in (401, 403):
            raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Intervals.icu says you're not connected any more. Please connect again.") from None
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="Intervals.icu isn't answering at the moment.") from None
    except (requests.RequestException, ValueError):
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail="Intervals.icu isn't answering at the moment.") from None


def summed_up(found: list[dict[str, Any]]) -> dict[str, Any]:
    """What's in Intervals: how many runs, from where, and how many can't come over because Strava won't have it."""
    kept_back = [a for a in found if withheld(a)]
    runs = [a for a in found if not withheld(a) and a.get("type") in RUN_TYPES]
    years = Counter(str(a.get("start_date_local") or "")[:4] for a in runs)
    sources = Counter(SOURCES.get(str(a.get("source")), "Another app") for a in runs)
    return {
        "runs": len(runs),
        "others": len(found) - len(runs) - len(kept_back),
        "from_strava": len(kept_back),
        "years": [{"year": int(y), "runs": n} for y, n in sorted(years.items(), reverse=True) if y.isdigit()],
        "sources": [name for name, _ in sources.most_common()],
        "oldest": min((str(a["start_date_local"])[:10] for a in runs if a.get("start_date_local")), default=None),
    }


@router.get("/source")
def source(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """What has reached Intervals so far, and for how long that hasn't changed."""
    athlete = _current_athlete(db, user)
    now = time.monotonic()
    seen = _seen.get(athlete.id)
    if seen is None or now - seen["asked"] >= ASK_EVERY_S:
        found = summed_up(_ask(db, athlete.id))
        same = seen is not None and seen["found"] == found
        seen = _seen[athlete.id] = {"asked": now, "found": found, "since": seen["since"] if same else now}
    return {**seen["found"], "steady_s": round(now - seen["since"])}


@router.post("/import")
def start_import(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    athlete = _current_athlete(db, user)
    if _connection(db, athlete.id) is None:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Intervals.icu isn't connected yet.")
    return importing.start(athlete.id)


def might_be_races(runs: list[Run], since: int) -> list[Run]:
    """Runs that look like races but aren't marked as any: called one, or a race distance run about as fast as they ever have."""
    recent = [r for r in runs if r.local.year >= since and r.pace_s]
    marked = {r.local.date() for r in recent if r.is_race}
    names = {label for label, _, _ in RACE_CATEGORIES}
    if not recent:
        return []
    usual = median(r.pace_s for r in recent)
    best: dict[str, float] = {}
    for r in recent:
        kind = race_category(r.km)
        if kind in names:
            best[kind] = min(best.get(kind, 9e9), r.pace_s)
    found = []
    for r in recent:
        if r.is_race or r.local.date() in marked:
            continue
        kind = race_category(r.km)
        named = any(word in r.name.lower() for word in RACE_WORDS)
        quick = kind in names and r.pace_s <= best[kind] * 1.03 and r.pace_s <= usual * 0.93  # well under their everyday pace
        if named or quick:
            found.append((named + quick, r.local, r))
    return [r for _, _, r in sorted(found, key=lambda f: (f[0], f[1]), reverse=True)[:MAYBES]]


def _shown(run: Run, ids: dict[str, str]) -> dict[str, Any]:
    return {"id": run.id, "name": run.name, "date": run.local.date().isoformat(), "km": round(run.km, 1), "time_s": run.race_time_s if run.is_race else run.moving_s,
            "url": f"{SITE_URL}/activities/{ids[run.id]}" if ids.get(run.id) else None}  # fmt: skip


def take_labels(db: Session, athlete_id: UUID, found: list[dict[str, Any]]) -> int:
    """Copies names and race marks from Intervals onto the runs already here. How many changed."""
    here = {a.external_id: a for a in db.query(Activity).filter(Activity.athlete_id == athlete_id)}
    changed = 0
    for item in found:
        activity = here.get(str(item.get("id")))
        if activity is None or withheld(item):
            continue
        data = activity.source_data or {}
        fresh = {k: item.get(k) for k in ("race", "sub_type", "name")}
        if any((data.get(k) or None) != (v or None) for k, v in fresh.items()):
            activity.source_data = {**data, **fresh}
            activity.name = item.get("name") or activity.name
            changed += 1
    db.commit()
    return changed


@router.get("/races")
def races(check: bool = False, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """The runs marked as races, and those that might be. ``check`` looks again at what's marked in Intervals."""
    athlete = _current_athlete(db, user)
    changed = take_labels(db, athlete.id, _ask(db, athlete.id)) if check else 0
    runs = _runs(db, athlete.id)
    since = datetime.now(timezone.utc).year - 1
    marked = sorted((r for r in runs if r.is_race), key=lambda r: r.local, reverse=True)
    maybe = might_be_races(runs, since)
    wanted = [UUID(r.id) for r in marked + maybe]
    ids = {str(i): external for i, external in db.query(Activity.id, Activity.external_id).filter(Activity.id.in_(wanted))}
    mine = connection_free(db, athlete.id)
    return {
        "marked": [_shown(r, ids) for r in marked],
        "maybe": [_shown(r, ids) for r in maybe],
        "changed": changed,
        # Without Intervals they're ticked here, so every run has to be there to be found.
        "all": [{**_shown(r, {}), "url": None} for r in sorted(runs, key=lambda r: r.local, reverse=True)] if mine else None,
    }


def connection_free(db: Session, athlete_id: UUID) -> bool:
    return _connection(db, athlete_id) is None and garmin.has_any(db, athlete_id)


@router.post("/garmin")
def from_garmin(batch: garmin.Batch, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """Some of the activities in somebody's own Garmin file. Sent a few at a time, and the same ones twice do no harm."""
    return {"added": garmin.take(db, _current_athlete(db, user).id, batch.activities)}


class Races(BaseModel):
    ids: list[UUID] = Field(max_length=3000)


@router.put("/races")
def choose_races(chosen: Races, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    athlete = _current_athlete(db, user)
    if not connection_free(db, athlete.id):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Your races come from Intervals.icu, so mark them there.")
    changed = garmin.mark_races(db, athlete.id, set(chosen.ids))
    garmin.finish(athlete.id)
    return {"changed": changed}


def _latest(db: Session, athlete_id: UUID, field: str) -> float | None:
    """The newest value of a setting that Intervals copies onto each run."""
    value = Activity.source_data[field].as_float()
    return db.query(value).filter(Activity.athlete_id == athlete_id, Activity.activity_type.in_(RUN_TYPES), value > 0).order_by(Activity.started_at.desc()).limit(1).scalar()


@router.get("/effort")
def effort(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """What their training can be measured by, and the threshold there is for each."""
    athlete = _current_athlete(db, user)
    year = datetime.now(timezone.utc).year
    runs = [r for r in _runs(db, athlete.id) if r.local.year >= year - 1]
    newest = [UUID(r.id) for r in runs]
    power = db.query(func.count(Activity.id)).filter(Activity.id.in_(newest), Activity.average_power_watts > 0).scalar() if newest else 0
    by_hand = db.query(PowerThreshold).filter_by(athlete_id=athlete.id).order_by(PowerThreshold.starts_on).all()
    settings = db.get(AthleteSettings, athlete.id)
    speed = threshold_speed(runs)
    set_pace = _latest(db, athlete.id, "threshold_pace")  # metres a second
    has_power = power >= max(3, 0.3 * len(runs))
    ftp, estimate = _latest(db, athlete.id, "icu_ftp"), _latest(db, athlete.id, "icu_rolling_ftp")
    return {
        "runs": len(runs),
        "power": {
            "runs": power,
            "enough": has_power,
            "ftp": by_hand[-1].watts if by_hand else round(ftp) if ftp else None,
            "estimate": round(estimate) if estimate else None,
            "dated": len(by_hand) > 1 or any(t.starts_on != ALWAYS for t in by_hand),
        },
        "pace": {
            "own_s": settings.threshold_pace_s if settings else None,
            "races_s": round(1000 / speed) if speed else None,
            "intervals_s": round(1000 / set_pace) if set_pace else None,
        },
        "easy_to": settings.easy_to if settings else None,
        "by": (settings.intensity_by if settings else None) or ("power" if has_power else "pace"),
    }


class Effort(BaseModel):
    by: Literal["power", "pace"]
    ftp: int | None = Field(default=None, ge=80, le=600)
    pace_s: int | None = Field(default=None, ge=150, le=600)
    easy_to: int | None = Field(default=None, ge=60, le=900)  # watts, or seconds per km


@router.put("/effort")
def save_effort(choice: Effort, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    athlete = _current_athlete(db, user)
    settings = _settings(db, athlete.id)
    settings.intensity_by, settings.easy_to = choice.by, choice.easy_to
    if choice.by == "pace":
        settings.threshold_pace_s = choice.pace_s
    elif choice.ftp:
        by_hand = db.query(PowerThreshold).filter_by(athlete_id=athlete.id).all()
        if not any(t.starts_on != ALWAYS for t in by_hand):  # ones with dates were set with care: they stay
            for old in by_hand:
                db.delete(old)
            db.flush()
            db.add(PowerThreshold(athlete_id=athlete.id, starts_on=ALWAYS, watts=choice.ftp))
    db.commit()
    return effort(db, user)


@router.post("/done")
def finished(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    _settings(db, _current_athlete(db, user).id).welcomed_at = datetime.now(timezone.utc)
    db.commit()
    return {"finished": True}
