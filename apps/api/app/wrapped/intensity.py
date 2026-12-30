"""How training time splits between easy, moderate and hard, by heart rate, power and pace.

All three use the same rule: easy is zones 1-2, moderate runs from there up to threshold,
hard is above threshold. Heart rate and power come from Intervals.icu's zone times. Pace is
worked out here from each run's speed, because Intervals only has it when a threshold pace
was set; the threshold is estimated from that year's races. Power can also be given thresholds
by hand (PowerThreshold); runs they cover are recounted from their recorded watts.
"""

from __future__ import annotations

import math
import time
from collections import defaultdict
from datetime import date, datetime, timezone
from statistics import median
from typing import Any

from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.db.models import Activity, Athlete, AthleteSettings, IntervalsConnection, PowerThreshold, RunPower, RunSpeed
from app.intervals.client import IntervalsAPIError
from app.intervals.service import client_for
from app.wrapped.service import RUN_TYPES, Run

BIN_MS = 0.02  # speed histogram step, m/s
MAX_STEP_S = 10  # a longer gap between samples is a pause
EASY_POWER = 0.9  # top of power zone 2, as a share of threshold
EASY_PACE = 0.877  # top of pace zone 2, as a share of threshold speed (Intervals' default)
MIN_RUNS = 10

Split = list[float]  # seconds [easy, moderate, hard]


def histogram(times: list, values: list, step: float) -> dict[str, int]:
    """Seconds spent at each speed or power. Kept instead of zones so thresholds can change later."""
    bins: dict[str, float] = defaultdict(float)
    for i in range(1, min(len(times), len(values))):
        if values[i] is None or times[i] is None or times[i - 1] is None:
            continue
        bins[str(int(values[i] / step))] += min(times[i] - times[i - 1], MAX_STEP_S)
    return {k: round(v) for k, v in bins.items() if v >= 0.5}


def fetch_missing_speeds(db: Session, athlete: Athlete, limit: int = 30, time_budget_s: float = 12.0) -> dict[str, int]:
    return _fetch_missing(db, athlete, RunSpeed, "velocity_smooth", BIN_MS, limit, time_budget_s)


def fetch_missing_powers(db: Session, athlete: Athlete, limit: int = 30, time_budget_s: float = 12.0) -> dict[str, int]:
    return _fetch_missing(db, athlete, RunPower, "watts", 1, limit, time_budget_s)


def fetch_missing_details(db: Session, athlete: Athlete, limit: int = 40, time_budget_s: float = 20.0) -> int:
    """Pace and power together, for runs that have neither yet: one request a run instead of two."""
    connection = db.query(IntervalsConnection).filter_by(athlete_id=athlete.id, status="active").first()
    if connection is None:
        return 0
    client = client_for(connection)
    missing = (
        db.query(Activity)
        .outerjoin(RunSpeed, RunSpeed.activity_id == Activity.id)
        .outerjoin(RunPower, RunPower.activity_id == Activity.id)
        .filter(Activity.athlete_id == athlete.id, Activity.activity_type.in_(RUN_TYPES), or_(RunSpeed.activity_id.is_(None), RunPower.activity_id.is_(None)))
    )
    began, fetched = time.monotonic(), 0
    for activity in missing.order_by(Activity.started_at.desc()).limit(limit).all():
        if time.monotonic() - began > time_budget_s:
            break
        streams: dict[str, list] = {}
        try:
            streams = client.get_streams(str((activity.source_data or {}).get("id")), "time,velocity_smooth,watts")
        except IntervalsAPIError as exc:
            if exc.status_code not in (404, 422):
                break
        except Exception:
            break
        for table, stream, step in ((RunSpeed, "velocity_smooth", BIN_MS), (RunPower, "watts", 1)):
            if db.get(table, activity.id) is None:
                db.add(table(activity_id=activity.id, bins=histogram(streams.get("time") or [], streams.get(stream) or [], step), fetched_at=datetime.now(timezone.utc)))
        db.commit()
        fetched += 1
    return fetched


def _fetch_missing(
    db: Session, athlete: Athlete, table: Any, stream: str, step: float, limit: int, time_budget_s: float
) -> dict[str, int]:
    missing = (
        db.query(Activity)
        .outerjoin(table, table.activity_id == Activity.id)
        .filter(
            Activity.athlete_id == athlete.id, Activity.activity_type.in_(RUN_TYPES), table.activity_id.is_(None)
        )
    )
    connection = (
        db.query(IntervalsConnection)
        .filter(IntervalsConnection.athlete_id == athlete.id, IntervalsConnection.status == "active")
        .first()
    )
    if connection is None:
        return {"fetched": 0, "remaining": missing.count()}
    client = client_for(connection)
    began, fetched = time.monotonic(), 0
    for activity in missing.order_by(Activity.started_at.desc()).limit(limit).all():
        if time.monotonic() - began > time_budget_s:
            break
        bins: dict[str, int] = {}
        try:
            streams = client.get_streams(str((activity.source_data or {}).get("id")), f"time,{stream}")
            bins = histogram(streams.get("time") or [], streams.get(stream) or [], step)
        except IntervalsAPIError as exc:
            if exc.status_code not in (404, 422):
                break
        except Exception:
            break
        db.add(table(activity_id=activity.id, bins=bins, fetched_at=datetime.now(timezone.utc)))
        db.commit()
        fetched += 1
    return {"fetched": fetched, "remaining": missing.count()}


def threshold_speed(runs: list[Run]) -> float | None:
    """Speed (m/s) that could be held for an hour, from races of roughly 17 minutes to 2 hours."""
    hour = [
        r.km * 1000 * (3600 / r.race_time_s) ** (1 / 1.06) / 3600
        for r in runs
        if r.is_race and 1000 <= r.race_time_s <= 7500
    ]
    return median(hour) if hour else None


def _seconds(zones: Any) -> list[float]:
    """Intervals sends plain numbers, or {"id": "Z1", "secs": 60} (plus extras like sweet spot)."""
    if not isinstance(zones, list):
        return []
    if any(isinstance(z, dict) for z in zones):
        return [z.get("secs") or 0 for z in zones if isinstance(z, dict) and str(z.get("id", "")).startswith("Z")]
    return [z or 0 for z in zones]


def split_zones(zones: Any, tops: Any, threshold: float | None) -> Split | None:
    """``tops`` are the zones' upper limits, in the same unit as ``threshold``."""
    seconds = _seconds(zones)
    if sum(seconds) <= 0 or not isinstance(tops, list) or len(tops) < len(seconds) or not threshold:
        return None
    split: Split = [0.0, 0.0, 0.0]
    for i, secs in enumerate(seconds):
        bottom = tops[i - 1] if i else 0
        split[0 if i < 2 else 1 if bottom < threshold * 0.985 else 2] += secs
    return split


def _top_of_easy(tops: Any, threshold: float | None) -> int | None:
    """The top of zone 2 as a percentage of ``threshold``."""
    if not isinstance(tops, list) or len(tops) < 2 or not tops[1] or not threshold:
        return None
    return round(100 * tops[1] / threshold)


def split_speeds(bins: dict[str, int] | None, threshold: float | None, easy: float | None = None) -> Split | None:
    if not bins or not threshold:
        return None
    split: Split = [0.0, 0.0, 0.0]
    for key, secs in bins.items():
        speed = (int(key) + 0.5) * BIN_MS
        split[0 if speed < (easy or threshold * EASY_PACE) else 1 if speed < threshold else 2] += secs
    return split


def split_watts(bins: dict[str, int] | None, threshold: int | None, easy: int | None = None) -> Split | None:
    if not bins or not threshold:
        return None
    split: Split = [0.0, 0.0, 0.0]
    for key, secs in bins.items():
        watts = int(key)
        split[0 if watts <= (easy or threshold * EASY_POWER) else 1 if watts <= threshold else 2] += secs
    return split


def manual_threshold(day: date, thresholds: list[tuple[date, int]]) -> int | None:
    """``thresholds`` are (first day, watts), oldest first."""
    return next((watts for start, watts in reversed(thresholds) if start <= day), None)


def describe(split: Split) -> dict[str, Any]:
    easy, moderate, hard = (s / (sum(split) or 1) for s in split)
    if moderate >= easy and moderate >= hard:
        kind = "threshold"
    elif hard > easy:
        kind = "hard"
    else:
        kind = "polarized" if hard > moderate else "pyramidal"
    # Treff et al. 2019. Above 2.0 counts as polarized.
    index = round(math.log10(easy / moderate * hard * 100), 2) if min(easy, moderate, hard) > 0 else None
    return {"seconds": [round(s) for s in split], "kind": kind, "index": index}


def intensity_summary(
    year: int,
    runs_all: list[Run],
    sources: dict[str, dict[str, Any]],
    speeds: dict[str, dict[str, int]],
    powers: dict[str, dict[str, int]] | None = None,
    power_thresholds: list[tuple[date, int]] | None = None,
    pace: int | None = None,
    chosen: str | None = None,
    easy_to: int | None = None,
) -> list[dict[str, Any]]:
    """One entry per measure that has enough runs this year. ``pace`` is a threshold pace set by hand (seconds per km), and
    ``chosen`` the measure to go by, and ``easy_to`` where easy ends on that one (watts, or seconds per km)."""
    easy_watts = easy_to if chosen == "power" else None
    easy_speed = 1000 / easy_to if easy_to and chosen == "pace" else None

    def year_of(which: int) -> dict[str, dict[str, Any]]:
        runs = sorted((r for r in runs_all if r.local.year == which), key=lambda r: r.local)
        speed = 1000 / pace if pace else threshold_speed(runs)
        found: dict[str, dict[str, Any]] = {
            key: {"total": [0.0] * 3, "months": [[0.0] * 3 for _ in range(12)], "runs": 0, "threshold": [], "manual": False, "easy_to": None}
            for key in ("hr", "power", "pace")
        }
        for run in runs:
            s = sources.get(run.id, {})
            splits = {
                "hr": (split_zones(s.get("icu_hr_zone_times"), s.get("icu_hr_zones"), s.get("lthr")), s.get("lthr")),
                # Power zones are percentages of FTP.
                "power": (split_zones(s.get("icu_zone_times"), s.get("icu_power_zones"), 100), s.get("icu_ftp")),
                "pace": (split_speeds(speeds.get(run.id), speed, easy_speed), round(1000 / speed) if speed else None),
            }
            # Where easy ends, as a percentage of threshold.
            ends = {
                "hr": _top_of_easy(s.get("icu_hr_zones"), s.get("lthr")),
                "power": _top_of_easy(s.get("icu_power_zones"), 100),
                "pace": round(100 * easy_speed / speed) if easy_speed and speed else round(EASY_PACE * 100),
            }
            watts = manual_threshold(run.local.date(), power_thresholds or [])
            recounted = split_watts((powers or {}).get(run.id), watts, easy_watts)
            if recounted:
                splits["power"] = (recounted, watts)
                ends["power"] = round(100 * easy_watts / watts) if easy_watts and watts else round(EASY_POWER * 100)
                found["power"]["manual"] = True
            for key, (split, threshold) in splits.items():
                if split is None:
                    continue
                entry = found[key]
                entry["runs"] += 1
                entry["easy_to"] = ends[key] or entry["easy_to"]
                if threshold and threshold not in entry["threshold"][-1:]:
                    entry["threshold"].append(threshold)
                for i in range(3):
                    entry["total"][i] += split[i]
                    entry["months"][run.local.month - 1][i] += split[i]
        return {k: v for k, v in found.items() if v["runs"] >= MIN_RUNS}

    now, before = year_of(year), year_of(year - 1)
    return [
        {
            "key": key,
            "runs": entry["runs"],
            "easy_to": entry["easy_to"],
            **describe(entry["total"]),
            "months": [[round(s) for s in month] for month in entry["months"]],
            # Hand-set values in full, otherwise the first and last of the year.
            "threshold": (entry["threshold"] if entry["manual"] else [entry["threshold"][0], entry["threshold"][-1]])
            if entry["threshold"]
            else None,
            "previous": describe(before[key]["total"]) if key in before else None,
            "own": key == "pace" and bool(pace),  # set by hand, not worked out from races
            "chosen": key == chosen,
        }
        for key, entry in now.items()
    ]


def load_intensity(db: Session, year: int, runs_all: list[Run]) -> list[dict[str, Any]]:
    from uuid import UUID

    ids = [UUID(r.id) for r in runs_all if r.local.year in (year, year - 1)]
    fields = ("icu_hr_zone_times", "icu_hr_zones", "lthr", "icu_zone_times", "icu_power_zones", "icu_ftp")
    sources = {
        str(i): {k: (data or {}).get(k) for k in fields}
        for i, data in db.query(Activity.id, Activity.source_data).filter(Activity.id.in_(ids))
    }
    speeds = {str(i): bins for i, bins in db.query(RunSpeed.activity_id, RunSpeed.bins).filter(RunSpeed.activity_id.in_(ids))}
    powers = {str(i): bins for i, bins in db.query(RunPower.activity_id, RunPower.bins).filter(RunPower.activity_id.in_(ids))}
    thresholds = [
        (start, watts)
        for start, watts in db.query(PowerThreshold.starts_on, PowerThreshold.watts)
        .filter(PowerThreshold.athlete_id.in_(db.query(Activity.athlete_id).filter(Activity.id.in_(ids))))
        .order_by(PowerThreshold.starts_on)
    ]
    whose = db.query(Activity.athlete_id).filter(Activity.id.in_(ids[:1])).scalar()
    settings = db.get(AthleteSettings, whose) if whose else None
    pace, chosen, easy_to = (settings.threshold_pace_s, settings.intensity_by, settings.easy_to) if settings else (None, None, None)
    return intensity_summary(year, runs_all, sources, speeds, powers, thresholds, pace, chosen, easy_to)
