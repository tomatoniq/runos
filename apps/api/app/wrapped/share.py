"""Public links to one year's wrapped: anyone with the code can view it, no login."""

from __future__ import annotations

import secrets
from datetime import datetime, timezone
from typing import Any

from sqlalchemy.orm import Session

from app.db.models import WrappedShare
from app.wrapped.service import haversine_km

HEART_KEYS = {"hr_avg", "hr_max", "avg_hr", "hr"}

# What a link can leave out. The words for them are in ShareButton.tsx.
PARTS = ("maps", "replays", "places", "races", "heart_rate", "times", "intensity", "weather", "other")


def hidden_parts(chosen: list[str]) -> list[str]:
    """What's left out in full: hiding the places hides whatever would give them away."""
    hidden = {p for p in chosen if p in PARTS}
    if "places" in hidden:
        hidden |= {"maps", "replays"}
    return [p for p in PARTS if p in hidden]


def get_share(db: Session, athlete_id: Any, year: int) -> WrappedShare | None:
    return db.query(WrappedShare).filter_by(athlete_id=athlete_id, year=year).first()


def save_share(db: Session, athlete_id: Any, year: int, hidden: list[str]) -> WrappedShare:
    """Create the year's link, or change what it leaves out (the code stays the same)."""
    share = get_share(db, athlete_id, year)
    now = datetime.now(timezone.utc)
    if share is None:
        share = WrappedShare(athlete_id=athlete_id, year=year, token=secrets.token_urlsafe(16), created_at=now)
        db.add(share)
    share.hidden = [p for p in PARTS if p in hidden]
    share.include_maps = "maps" not in hidden_parts(share.hidden)
    share.updated_at = now
    db.commit()
    return share


def without_heart_rate(recording: dict[str, Any]) -> dict[str, Any]:
    return {
        **recording,
        "points": [[*p[:4], None] for p in recording["points"]],
        "splits": [{**s, "hr": None} for s in recording["splits"]],
    }


def public_payload(payload: dict[str, Any], hidden: list[str]) -> dict[str, Any]:
    """The wrapped without the parts its owner leaves out, which never leave the server. Runs are always placed at their
    city's centre instead of their own location."""
    gone = set(hidden_parts(hidden))
    places = payload["places"]

    def city_centre(lat: float, lng: float) -> tuple[float, float]:
        near = [(haversine_km((p["lat"], p["lng"]), (lat, lng)), p["lat"], p["lng"]) for p in places]
        if near and min(near)[0] <= 60:
            return min(near)[1:]
        return round(lat, 1), round(lng, 1)

    def clean(value: Any) -> Any:
        if isinstance(value, list):
            return [clean(v) for v in value]
        if not isinstance(value, dict):
            return value
        out = {k: None if "heart_rate" in gone and k in HEART_KEYS else clean(v) for k, v in value.items()}
        is_place = "runs" in out
        if not is_place and out.get("lat") is not None and out.get("lng") is not None:
            out["lat"], out["lng"] = city_centre(out["lat"], out["lng"])
        if "places" in gone:
            for key in ("lat", "lng", "place"):
                if key in out:
                    out[key] = None
        if "races" in gone:
            if out.get("is_race"):
                out["name"] = "Run"
            if "is_race" in out:
                out["is_race"] = False
            if isinstance(out.get("races"), int):
                out["races"] = 0
            if "race_types" in out:
                out["race_types"] = []
        if isinstance(out.get("date"), str):  # a run, or something about one
            if "places" in gone and "name" in out:
                out["name"] = "Race" if value.get("is_race") and "races" not in gone or "time_s" in out else "Run"  # named after where it was
            if "times" in gone and "T" in out["date"]:
                out["date"] = f"{out['date'][:10]}T00:00"
        return out

    result = clean({k: v for k, v in payload.items() if k != "best_race"})
    result["best_race"] = payload.get("best_race")
    result["replays"] = "replays" not in gone
    result["hidden"] = sorted(gone)
    if "heart_rate" in gone:
        result["intensity"] = [m for m in result.get("intensity", []) if m["key"] != "hr"]
        if result["best_race"]:
            result["best_race"] = without_heart_rate(result["best_race"])
    if "maps" in gone:
        result["top_cities"] = []
    if "replays" in gone or "races" in gone:
        result["best_race"] = None
    if "races" in gone:
        result["races"] = []
    if "places" in gone:
        result["places"], result["journey"], result["geo"] = [], [], None
    if "intensity" in gone:
        result["intensity"] = []
    if "weather" in gone:
        result["weather"] = None
        for race in result.get("races", []):
            race["start_temp_c"] = race["weather"] = None
    if "other" in gone:
        result["other_activities"] = []
    if "times" in gone and "highlights" in result:
        result["highlights"] |= {"earliest_run": None, "latest_run": None, "latest_finish": None, "time_of_day": [], "hours": [], "weekdays": []}
        if result.get("previous_highlights"):
            result["previous_highlights"] |= {"earliest": None, "latest": None}
    return result
