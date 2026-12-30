"""Names for the places somebody runs, where their runs aren't named after them. Garmin calls a run "Adelaide Running", which
says where it was; "Morning Run" doesn't. From OpenStreetMap, which is asked only about a rounded point."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

import requests
from sqlalchemy.orm import Session

from app.db.models import PlaceName
from app.wrapped.service import build_places, haversine_km, infer_missing_locations, load_year_activities
from app.wrapped.water import _overpass

# The nearest of the first of these that's near enough: a city names everything round it.
REACH_KM = (("city", 25.0), ("town", 12.0), ("village", 6.0))
MOST = 12  # places looked up at a time, those run in most first


def nearest(found: list[dict[str, Any]], lat: float, lng: float) -> str | None:
    for kind, reach in REACH_KM:
        near = [(haversine_km((lat, lng), (n["lat"], n["lon"])), n["tags"]) for n in found if n.get("tags", {}).get("place") == kind and n["tags"].get("name")]
        near = sorted((d, t.get("name:en") or t["name"]) for d, t in near if d <= reach)
        if near:
            return near[0][1]
    return None


def name_places(db: Session, athlete_id: Any) -> int:
    runs = infer_missing_locations(load_year_activities(db, athlete_id, datetime.now(timezone.utc).year)[0])
    named = [(p.lat, p.lng, p.name) for p in db.query(PlaceName).filter(PlaceName.athlete_id == athlete_id)]
    nameless = sorted((p for p in build_places(runs, named) if not p["label"]), key=lambda p: -p["runs"])[:MOST]
    now, added = datetime.now(timezone.utc), 0
    for place in nameless:
        lat, lng = round(place["lat"], 2), round(place["lng"], 2)
        parts = "".join(f'node["place"="{kind}"]["name"](around:{int(km * 1000)},{lat},{lng});' for kind, km in REACH_KM)
        try:
            name = nearest(_overpass(f"[out:json][timeout:25];({parts});out;"), place["lat"], place["lng"])
        except (requests.RequestException, ValueError):
            break  # another time
        if name:
            db.add(PlaceName(athlete_id=athlete_id, lat=place["lat"], lng=place["lng"], name=name[:100], created_at=now, updated_at=now))
            added += 1
    db.commit()
    return added
