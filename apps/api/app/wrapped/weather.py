"""Weather during each outdoor run, from its place and the hours it was run.

Data: Open-Meteo.com (CC BY 4.0). Only a city centre rounded to ~10 km and a date
range are sent.
"""

from __future__ import annotations

import time
from collections import Counter
from datetime import date, datetime, timedelta, timezone
from typing import Any

import requests
from sqlalchemy.orm import Session

from app.db.models import Activity, RunWeather
from app.wrapped.service import Run, cluster_runs, infer_missing_locations, load_year_activities

URL = "https://historical-forecast-api.open-meteo.com/v1/forecast"
HOURLY = (
    "temperature_2m,apparent_temperature,precipitation,snowfall,snow_depth,cloud_cover,is_day,wind_speed_10m"
)
MAX_GAP_DAYS = 30  # runs in one place further apart than this are asked for separately

SNOW_CM = 0.1  # fell during the run
RAIN_MM = 0.3  # fell during the run: less than this is a few drops
SUNNY_CLOUD = 50.0  # % cloud
SNOW_GROUND_CM = 2.0
BAND_C = 5


def summarise(hourly: dict[str, list], start: datetime, seconds: int) -> dict[str, Any] | None:
    """Weather over a run. Instant values are averaged along it; rain and snow are
    added up (each hourly amount covers the hour *before* its timestamp)."""
    times = hourly["time"]
    first = datetime.fromisoformat(times[0]).replace(tzinfo=timezone.utc)
    begin = (start - first).total_seconds() / 3600
    end = begin + max(seconds, 60) / 3600
    if begin < 0 or end > len(times) - 1:
        return None

    def mean(key: str) -> float | None:
        values = hourly[key]
        steps = max(2, int((end - begin) * 4))
        total = 0.0
        for n in range(steps + 1):
            at = begin + (end - begin) * n / steps
            i = min(int(at), len(values) - 2)
            a, b = values[i], values[i + 1]
            if a is None or b is None:
                return None
            total += a + (b - a) * (at - i)
        return total / (steps + 1)

    def fallen(key: str) -> float | None:
        total = 0.0
        for i in range(int(begin), int(end) + 1):
            amount = hourly[key][i + 1] if i + 1 < len(times) else 0
            if amount is None:
                return None
            total += amount * max(0.0, min(end, i + 1) - max(begin, i))
        return total

    i = min(int(begin), len(times) - 2)
    a, b = hourly["temperature_2m"][i : i + 2]
    result = {
        "start_temp_c": None if a is None or b is None else a + (b - a) * (begin - i),
        "temp_c": mean("temperature_2m"),
        "feels_c": mean("apparent_temperature"),
        "cloud_pct": mean("cloud_cover"),
        "wind_kmh": mean("wind_speed_10m"),
        "snow_cm": fallen("snowfall"),
        "rain_mm": fallen("precipitation"),
    }
    daylight, depth = mean("is_day"), mean("snow_depth")
    if daylight is None or any(v is None for v in result.values()):
        return None
    # Precipitation includes snow: 7 cm of snow is 10 mm of water.
    result["rain_mm"] = max(0.0, result["rain_mm"] - result["snow_cm"] / 0.7)
    result = {k: round(v, 2) for k, v in result.items()}
    return result | {"daylight": daylight >= 0.5, "snow_depth_cm": round((depth or 0) * 100, 1)}


def condition(w: dict[str, Any]) -> str:
    if w["snow_cm"] >= SNOW_CM:
        return "snow"
    if w["rain_mm"] >= RAIN_MM:
        return "rain"
    if not w["daylight"]:
        return "dark"
    return "sun" if w["cloud_pct"] < SUNNY_CLOUD else "cloud"


CONDITIONS = ("sun", "cloud", "rain", "snow", "dark")


def weather_summary(runs: list[Run], weather: dict[str, dict[str, Any]], label=None) -> dict[str, Any] | None:
    """The year's weather. Treadmill runs and runs with no known place have none."""
    known = [(r, weather[r.id]) for r in runs if r.id in weather and r.type != "VirtualRun"]
    if not known:
        return None

    def describe(run: Run, w: dict[str, Any]) -> dict[str, Any]:
        return {
            "date": run.local.isoformat(timespec="minutes"),
            "name": run.name,
            "place": label(run.lat, run.lng) if label else None,
            "lat": run.lat,
            "lng": run.lng,
            "temp_c": round(w["temp_c"]),
            "feels_c": round(w["feels_c"]),
            "rain_mm": round(w["rain_mm"], 1),
            "km": round(run.km, 2),
        }

    def km(test) -> float:
        return round(sum(r.km for r, w in known if test(w)), 1)

    counts = Counter(condition(w) for _, w in known)
    bands = Counter(int(w["temp_c"] // BAND_C) for _, w in known)
    coldest = min(known, key=lambda k: k[1]["temp_c"])
    hottest = max(known, key=lambda k: k[1]["temp_c"])
    wettest = max(known, key=lambda k: k[1]["rain_mm"])
    return {
        "measured": len(known),
        "measured_km": km(lambda w: True),
        "conditions": [{"key": k, "count": counts[k], "km": km(lambda w, k=k: condition(w) == k)} for k in CONDITIONS],
        "bands": [
            {"min_c": b * BAND_C, "max_c": (b + 1) * BAND_C, "count": bands[b],
             "km": km(lambda w, b=b: int(w["temp_c"] // BAND_C) == b)}
            for b in range(min(bands), max(bands) + 1)
        ],
        "coldest": describe(*coldest),
        "hottest": describe(*hottest),
        "wettest": describe(*wettest) if wettest[1]["rain_mm"] >= RAIN_MM else None,
        "below_zero": sum(1 for _, w in known if w["temp_c"] < 0),
        "snow_ground": sum(1 for _, w in known if w["snow_depth_cm"] >= SNOW_GROUND_CM),
        "snow_ground_km": km(lambda w: w["snow_depth_cm"] >= SNOW_GROUND_CM),
    }


def load_weather(db: Session, athlete_id: Any) -> dict[str, dict[str, Any]]:
    rows = (
        db.query(RunWeather)
        .join(Activity, Activity.id == RunWeather.activity_id)
        .filter(Activity.athlete_id == athlete_id)
    )
    keys = ("start_temp_c", "temp_c", "feels_c", "rain_mm", "snow_cm", "snow_depth_cm", "cloud_pct", "wind_kmh", "daylight")
    return {str(row.activity_id): {k: getattr(row, k) for k in keys} for row in rows}


def date_ranges(days: list[date]) -> list[tuple[date, date]]:
    ranges: list[tuple[date, date]] = []
    for day in sorted(days):
        if ranges and (day - ranges[-1][1]).days <= MAX_GAP_DAYS:
            ranges[-1] = (ranges[-1][0], day)
        else:
            ranges.append((day, day))
    return ranges


def fetch_missing_weather(
    db: Session, athlete_id: Any, max_requests: int = 6, time_budget_s: float = 12.0
) -> dict[str, int]:
    """Look up weather for outdoor runs that have none, or no starting temperature. Stops at the
    first failure."""
    runs, _, _ = load_year_activities(db, athlete_id, 0)
    have = {str(i) for (i,) in db.query(RunWeather.activity_id).filter(RunWeather.start_temp_c.isnot(None))}
    clusters = cluster_runs([r for r in infer_missing_locations(runs) if r.type != "VirtualRun"])
    wanted = [(c, [r for r in c["runs"] if r.id not in have]) for c in clusters]
    ids = {r.id for _, missing in wanted for r in missing}
    activities = {
        str(a.id): a for a in db.query(Activity).filter(Activity.athlete_id == athlete_id) if str(a.id) in ids
    }
    began, asked, saved = time.monotonic(), 0, 0
    today = datetime.now(timezone.utc).date()
    for cluster, missing in wanted:
        starts = {r.id: activities[r.id].started_at for r in missing}
        starts = {k: v if v.tzinfo else v.replace(tzinfo=timezone.utc) for k, v in starts.items()}
        for first, last in date_ranges([s.date() for s in starts.values()]):
            if asked >= max_requests or time.monotonic() - began > time_budget_s:
                return {"saved": saved, "remaining": len(ids) - saved}
            asked += 1
            try:
                response = requests.get(
                    URL,
                    params={
                        "latitude": round(cluster["lat"], 1),
                        "longitude": round(cluster["lng"], 1),
                        "start_date": first.isoformat(),
                        # A long run can end the next day.
                        "end_date": min(last + timedelta(days=2), max(today, last)).isoformat(),
                        "hourly": HOURLY,
                        "timezone": "GMT",
                    },
                    timeout=15,
                )
                response.raise_for_status()
                hourly = response.json()["hourly"]
            except (requests.RequestException, ValueError, KeyError):
                return {"saved": saved, "remaining": len(ids) - saved}
            for run in missing:
                if first <= starts[run.id].date() <= last:
                    summary = summarise(hourly, starts[run.id], run.elapsed_s)
                    if summary:
                        db.merge(
                            RunWeather(
                                activity_id=activities[run.id].id, fetched_at=datetime.now(timezone.utc), **summary
                            )
                        )
                        saved += 1
            db.commit()
    return {"saved": saved, "remaining": len(ids) - saved}
