"""Public links to one year's wrapped: anyone with the code can view it, no login."""

from __future__ import annotations

import secrets
from datetime import datetime, timezone
from typing import Any

from sqlalchemy.orm import Session

from app.db.models import WrappedShare
from app.wrapped.service import haversine_km

PRIVATE_KEYS = {"hr_avg", "hr_max", "avg_hr"}  # only the owner sees heart rate


def get_share(db: Session, athlete_id: Any, year: int) -> WrappedShare | None:
    return db.query(WrappedShare).filter_by(athlete_id=athlete_id, year=year).first()


def save_share(db: Session, athlete_id: Any, year: int, include_maps: bool) -> WrappedShare:
    """Create the year's link, or update it (the code stays the same)."""
    share = get_share(db, athlete_id, year)
    now = datetime.now(timezone.utc)
    if share is None:
        share = WrappedShare(athlete_id=athlete_id, year=year, token=secrets.token_urlsafe(16), created_at=now)
        db.add(share)
    share.include_maps = include_maps
    share.updated_at = now
    db.commit()
    return share


def without_heart_rate(recording: dict[str, Any]) -> dict[str, Any]:
    return {
        **recording,
        "points": [[*p[:4], None] for p in recording["points"]],
        "splits": [{**s, "hr": None} for s in recording["splits"]],
    }


def public_payload(payload: dict[str, Any], include_maps: bool) -> dict[str, Any]:
    """The wrapped without private values: no heart rate, and runs placed at their
    city's centre instead of their own location."""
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
        out = {k: None if k in PRIVATE_KEYS else clean(v) for k, v in value.items()}
        is_place = "runs" in out
        if not is_place and out.get("lat") is not None and out.get("lng") is not None:
            out["lat"], out["lng"] = city_centre(out["lat"], out["lng"])
        return out

    result = clean(payload)
    result["intensity"] = [m for m in result.get("intensity", []) if m["key"] != "hr"]
    if not include_maps:
        result["top_cities"] = []
        result["best_race"] = None  # it's drawn along its route
    result["replays"] = include_maps
    if result.get("best_race"):
        result["best_race"] = without_heart_rate(result["best_race"])
    return result
