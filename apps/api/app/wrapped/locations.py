"""Fetch and store an approximate location for each outdoor run.

The location is the route's median point, rounded to 2 decimal places (~1 km). The
route itself is kept as a simplified line with its ends cut off (see tracks.py).
"""

from __future__ import annotations

import time
from datetime import datetime, timezone
from statistics import median
from typing import Any

from sqlalchemy import and_, or_
from sqlalchemy.orm import Session

from app.db.models import Activity, ActivityLocation, Athlete, IntervalsConnection
from app.intervals.client import IntervalsAPIError, IntervalsClient
from app.intervals.security import decrypt_api_key
from app.wrapped.tracks import compact_track

GPS_TYPES = ("Run", "TrailRun")
PRECISION = 2


def route_centre(payload: dict[str, Any]) -> tuple[float, float] | None:
    """Median point of the route, rounded to ~1 km.

    The median (not the bounding-box centre) ignores GPS glitches: a watch that
    briefly reports a stale fix from another continent would otherwise drag the
    centre into the ocean between the two.
    """
    points = [
        (float(p[0]), float(p[1]))
        for p in payload.get("latlngs") or []
        if isinstance(p, (list, tuple)) and len(p) >= 2 and p[0] is not None and p[1] is not None
    ]
    if not points:
        return None
    lat = round(median(p[0] for p in points), PRECISION)
    lng = round(median(p[1] for p in points), PRECISION)
    if not (-90 <= lat <= 90 and -180 <= lng <= 180):
        return None
    return lat, lng


def missing_location_query(db: Session, athlete_id: Any):
    return (
        db.query(Activity)
        .outerjoin(ActivityLocation, ActivityLocation.activity_id == Activity.id)
        .filter(
            Activity.athlete_id == athlete_id,
            Activity.activity_type.in_(GPS_TYPES),
            or_(
                ActivityLocation.activity_id.is_(None),
                and_(ActivityLocation.has_gps.is_(True), ActivityLocation.track.is_(None)),
            ),
        )
    )


def fetch_missing_locations(
    db: Session,
    athlete: Athlete,
    limit: int = 60,
    time_budget_s: float = 25.0,
) -> dict[str, int]:
    """Fetch locations and routes for runs that don't have them yet, newest first.

    Stops after ``limit`` activities, ``time_budget_s`` seconds, or the first upstream
    error other than "not found", so it's safe to call from a request.
    """
    connection = (
        db.query(IntervalsConnection)
        .filter(IntervalsConnection.athlete_id == athlete.id, IntervalsConnection.status == "active")
        .first()
    )
    if connection is None:
        return {"fetched": 0, "remaining": missing_location_query(db, athlete.id).count()}

    client = IntervalsClient(decrypt_api_key(connection.encrypted_api_key))
    pending = missing_location_query(db, athlete.id).order_by(Activity.started_at.desc()).limit(limit).all()
    started = time.monotonic()
    fetched = 0
    for activity in pending:
        if time.monotonic() - started > time_budget_s:
            break
        source = activity.source_data or {}
        intervals_id = source.get("id")
        is_race = source.get("race") is True or source.get("sub_type") == "RACE"
        centre = None
        track = ""
        if intervals_id:
            try:
                payload = client.get_activity_map(str(intervals_id))
                centre = route_centre(payload)
                track = compact_track(payload, is_race=is_race)
            except IntervalsAPIError as exc:
                if exc.status_code != 404:
                    break
            except Exception:
                break
        existing = db.get(ActivityLocation, activity.id)
        if existing is not None:
            # Keep the stored point: it may have been corrected by hand.
            existing.track = track
        else:
            db.add(
                ActivityLocation(
                    activity_id=activity.id,
                    has_gps=centre is not None,
                    lat=centre[0] if centre else None,
                    lng=centre[1] if centre else None,
                    track=track,
                    fetched_at=datetime.now(timezone.utc),
                )
            )
        fetched += 1
        if fetched % 20 == 0:
            db.commit()
    db.commit()
    return {"fetched": fetched, "remaining": missing_location_query(db, athlete.id).count()}
