"""Year-in-review ("wrapped") summaries built from stored activities.

Everything here except ``load_year_activities`` is pure, so it can be tested
without a database.
"""

from __future__ import annotations

import math
from collections import Counter, defaultdict
from dataclasses import dataclass, replace
from datetime import date, datetime, timedelta
from typing import Any, Iterable

from sqlalchemy import extract
from sqlalchemy.orm import Session

from app.db.models import Activity, ActivityLocation
from app.wrapped.tracks import decode

RUN_TYPES = {"Run", "VirtualRun", "TrailRun"}
MIN_FASTEST_KM = 5.0

# (label, min km, max km). Checked in order; anything longer than a marathon is an ultra.
RACE_CATEGORIES = (
    ("5K", 4.7, 5.5),
    ("10K", 9.5, 10.7),
    ("Half Marathon", 20.6, 21.9),
    ("Marathon", 41.4, 43.6),
)

TIME_OF_DAY = (
    ("dawn", 0, 7),
    ("morning", 7, 11),
    ("midday", 11, 14),
    ("afternoon", 14, 18),
    ("evening", 18, 24),
)


@dataclass(frozen=True)
class Run:
    id: str
    local: datetime
    name: str
    type: str
    km: float
    moving_s: int
    elapsed_s: int
    elevation_m: float
    hr_avg: float | None
    hr_max: float | None
    calories: float | None
    is_race: bool
    achievements: int
    lat: float | None = None
    lng: float | None = None
    location_inferred: bool = False

    @property
    def pace_s(self) -> float | None:
        if self.km <= 0 or self.moving_s <= 0:
            return None
        return self.moving_s / self.km

    @property
    def race_time_s(self) -> int:
        return self.elapsed_s or self.moving_s


def local_start(activity: Activity) -> datetime:
    raw = (activity.source_data or {}).get("start_date_local")
    if isinstance(raw, str):
        try:
            return datetime.fromisoformat(raw.replace("Z", "")).replace(tzinfo=None)
        except ValueError:
            pass
    return activity.started_at.replace(tzinfo=None)


def to_run(activity: Activity, location: tuple[float, float] | None = None) -> Run | None:
    if activity.activity_type not in RUN_TYPES:
        return None
    km = (activity.distance_meters or 0) / 1000
    if km <= 0:
        return None
    data = activity.source_data or {}
    achievements = data.get("icu_achievements")
    return Run(
        id=str(activity.id),
        local=local_start(activity),
        name=(activity.name or activity.activity_type or "Run").strip(),
        type=activity.activity_type,
        km=km,
        moving_s=activity.moving_time_seconds or activity.elapsed_time_seconds or 0,
        elapsed_s=activity.elapsed_time_seconds or activity.moving_time_seconds or 0,
        elevation_m=activity.elevation_gain_meters or 0.0,
        hr_avg=activity.average_heart_rate,
        hr_max=activity.maximum_heart_rate,
        calories=activity.calories,
        is_race=data.get("race") is True or data.get("sub_type") == "RACE",
        achievements=len(achievements) if isinstance(achievements, list) else 0,
        lat=location[0] if location else None,
        lng=location[1] if location else None,
    )


def race_category(km: float) -> str:
    for label, low, high in RACE_CATEGORIES:
        if low <= km <= high:
            return label
    if km > RACE_CATEGORIES[-1][2]:
        return "Ultra"
    return f"{km:.1f} km"


def _round(value: float | None, digits: int = 1) -> float | None:
    return None if value is None else round(value, digits)


def run_payload(run: Run) -> dict[str, Any]:
    return {
        "id": run.id,
        "date": run.local.isoformat(timespec="minutes"),
        "month": run.local.month,
        "name": run.name,
        "type": run.type,
        "km": round(run.km, 2),
        "moving_s": run.moving_s,
        "pace_s": _round(run.pace_s),
        "elevation_m": round(run.elevation_m),
        "hr_avg": _round(run.hr_avg, 0),
        "is_race": run.is_race,
        "lat": run.lat,
        "lng": run.lng,
        "indoor": run.type == "VirtualRun",
        "location_inferred": run.location_inferred,
    }


# ---------- Places ----------

PLACE_RADIUS_KM = 30.0
EARTH_RADIUS_KM = 6371.0
_NAME_SUFFIXES = (" Trail Running", " Trail Run", " Running", " Run")
_NOT_PLACES = {"morning", "afternoon", "evening", "lunch", "night", "easy", "long", "tempo", "recovery"}


def haversine_km(a: tuple[float, float], b: tuple[float, float]) -> float:
    lat1, lng1, lat2, lng2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin((lng2 - lng1) / 2) ** 2
    return 2 * EARTH_RADIUS_KM * math.asin(min(1.0, math.sqrt(h)))


def place_from_name(name: str) -> str | None:
    """Guess a place from an activity title like "Kyiv Running" or "Salzburg - 4 x 8 minutes"."""
    head, sep, _ = name.partition(" - ")
    head = head.strip()
    for suffix in _NAME_SUFFIXES:
        if head.endswith(suffix):
            head = head[: -len(suffix)].strip()
            break
    else:
        if not sep:
            return None  # e.g. "Kyiv Half Marathon 2026": no clear place part
    words = head.split()
    if not words or len(words) > 3 or words[0].lower() in _NOT_PLACES:
        return None
    return head


def infer_missing_locations(runs: list[Run]) -> list[Run]:
    """Give runs without GPS (treadmill, watch without a fix) an assumed location
    when the nearest located runs before and after them are in the same city.

    The assumed point is the midpoint of those two neighbours. Runs between two
    different cities are left without a location.
    """
    ordered = sorted(runs, key=lambda r: r.local)
    located = [i for i, r in enumerate(ordered) if r.lat is not None and r.lng is not None]
    result = list(ordered)
    pos = 0  # index into ``located`` of the first located run after i
    for i, run in enumerate(ordered):
        while pos < len(located) and located[pos] <= i:
            pos += 1
        if run.lat is not None and run.lng is not None:
            continue
        if pos == 0 or pos >= len(located):
            continue
        before, after = ordered[located[pos - 1]], ordered[located[pos]]
        if haversine_km((before.lat, before.lng), (after.lat, after.lng)) > PLACE_RADIUS_KM:
            continue
        result[i] = replace(
            run,
            lat=round((before.lat + after.lat) / 2, 2),
            lng=round((before.lng + after.lng) / 2, 2),
            location_inferred=True,
        )
    return result


def cluster_runs(runs: list[Run]) -> list[dict[str, Any]]:
    """Group located runs into places (~30 km), ordered by first visit.

    Each cluster has "lat"/"lng" (running mean) and "runs" (members, in date order).
    """
    clusters: list[dict[str, Any]] = []
    for run in sorted((r for r in runs if r.lat is not None and r.lng is not None), key=lambda r: r.local):
        point = (run.lat, run.lng)
        home = next(
            (c for c in clusters if haversine_km((c["lat"], c["lng"]), point) <= PLACE_RADIUS_KM),
            None,
        )
        if home is None:
            home = {"lat": run.lat, "lng": run.lng, "runs": []}
            clusters.append(home)
        home["runs"].append(run)
        n = len(home["runs"])
        home["lat"] += (run.lat - home["lat"]) / n
        home["lng"] += (run.lng - home["lng"]) / n

    return clusters


MIN_CITY_RUNS = 10
MAX_CITIES = 5
# Track points further than this from the city are glitches (or a wrong-continent GPS fix).
CITY_REACH_KM = 45.0


def top_cities(places: list[dict[str, Any]]) -> list[int]:
    """Indexes of places with more than MIN_CITY_RUNS runs, most runs first."""
    busy = [i for i, p in enumerate(places) if p["runs"] > MIN_CITY_RUNS]
    return sorted(busy, key=lambda i: -places[i]["runs"])[:MAX_CITIES]


def top_city_centres(runs_all: list[Run]) -> list[tuple[float, float]]:
    """Centres of every year's top cities (the same city can appear once per year)."""
    runs_all = infer_missing_locations(runs_all)
    centres = []
    for year in sorted({r.local.year for r in runs_all}, reverse=True):
        places = build_places([r for r in runs_all if r.local.year == year])
        centres += [(places[i]["lat"], places[i]["lng"]) for i in top_cities(places)]
    return centres


def city_routes(year: int, runs_all: list[Run], tracks: dict[str, str]) -> list[dict[str, Any]]:
    """The routes run in each top city that year, oldest first.

    ``tracks`` maps run id to its stored lines. ``place`` indexes into the year's places.
    ``before`` holds the lines of earlier years' runs there, and ``before_since`` the first of those years.
    """
    runs = [r for r in infer_missing_locations(runs_all) if r.local.year == year]
    earlier = [
        (line, decode(line)[0], r.local.year) for r in runs_all if r.local.year < year for line in (tracks.get(r.id) or "").split()
    ]
    clusters = cluster_runs(runs)
    cities = []
    for i in top_cities(build_places(runs)):
        centre = (clusters[i]["lat"], clusters[i]["lng"])
        routes = []
        for run in clusters[i]["runs"]:
            lines = [
                line
                for line in (tracks.get(run.id) or "").split()
                if haversine_km(centre, decode(line)[0]) <= CITY_REACH_KM
            ]
            if lines:
                routes.append(
                    {
                        "date": run.local.date().isoformat(),
                        "race": run.name if run.is_race else None,
                        "lines": lines,
                    }
                )
        near = [(line, when) for line, start, when in earlier if haversine_km(centre, start) <= CITY_REACH_KM]
        cities.append(
            {
                "place": i,
                "centre": centre,
                "routes": routes,
                "before": [line for line, _ in near],
                "before_since": min((when for _, when in near), default=None),
            }
        )
    return cities


def build_journey(runs: list[Run]) -> list[dict[str, Any]]:
    """The year as a sequence of stays: a new leg each time the place changes.

    ``place`` indexes into build_places() (same clustering, same order).
    """
    clusters = cluster_runs(runs)
    place_of = {id(r): i for i, c in enumerate(clusters) for r in c["runs"]}
    located = sorted((r for r in runs if id(r) in place_of), key=lambda r: r.local)
    legs: list[dict[str, Any]] = []
    visited: set[int] = set()
    for run in located:
        place = place_of[id(run)]
        if legs and legs[-1]["place"] == place:
            leg = legs[-1]
        else:
            leg = {
                "place": place,
                "first_visit": place not in visited,
                "start": run.local.date().isoformat(),
                "end": run.local.date().isoformat(),
                "runs": 0,
                "km": 0.0,
                "races": 0,
                "race_types": [],
            }
            visited.add(place)
            legs.append(leg)
        leg["end"] = run.local.date().isoformat()
        leg["runs"] += 1
        leg["km"] = round(leg["km"] + run.km, 1)
        if run.is_race:
            leg["races"] += 1
            leg["race_types"].append(race_category(run.km))
    return legs


def build_places(
    runs: list[Run],
    place_names: list[tuple[float, float, str]] | None = None,
) -> list[dict[str, Any]]:
    """Group located runs into places (~30 km), ordered by first visit.

    ``place_names`` are (lat, lng, name) the athlete chose; they win over names
    guessed from run titles for any place within ~30 km.
    """
    clusters = cluster_runs(runs)
    places = []
    for c in clusters:
        members: list[Run] = c["runs"]
        names = Counter(p for p in (place_from_name(r.name) for r in members) if p)
        places.append(
            {
                "lat": round(c["lat"], 2),
                "lng": round(c["lng"], 2),
                "label": names.most_common(1)[0][0] if names else None,
                "runs": len(members),
                "km": round(sum(r.km for r in members), 1),
                "races": sum(1 for r in members if r.is_race),
                "race_types": [race_category(r.km) for r in sorted(members, key=lambda r: r.km) if r.is_race],
                "indoor": sum(1 for r in members if r.type == "VirtualRun"),
                "first_date": members[0].local.date().isoformat(),
                "last_date": members[-1].local.date().isoformat(),
            }
        )

    # A title can name a city the run wasn't in (e.g. a "Kyiv Running" recorded in
    # Lima). Keep each name only on the place with the most runs; the others fall
    # back to their country on the page.
    best: dict[str, dict[str, Any]] = {}
    for place in places:
        label = place["label"]
        if label and (label not in best or place["runs"] > best[label]["runs"]):
            best[label] = place
    for place in places:
        if place["label"] and best[place["label"]] is not place:
            place["label"] = None

    for place in places:
        chosen = [
            (haversine_km((lat, lng), (place["lat"], place["lng"])), name)
            for lat, lng, name in place_names or []
        ]
        chosen = [c for c in chosen if c[0] <= PLACE_RADIUS_KM]
        if chosen:
            place["label"] = min(chosen)[1]
    return places


def geo_summary(places: list[dict[str, Any]]) -> dict[str, Any] | None:
    if not places:
        return None
    home = max(places, key=lambda p: p["runs"])
    furthest = max(places, key=lambda p: haversine_km((home["lat"], home["lng"]), (p["lat"], p["lng"])))
    spread = max(
        (haversine_km((a["lat"], a["lng"]), (b["lat"], b["lng"])) for a in places for b in places),
        default=0.0,
    )
    return {
        "home": home,
        "furthest": furthest if furthest is not home else None,
        "furthest_km": round(haversine_km((home["lat"], home["lng"]), (furthest["lat"], furthest["lng"]))),
        "spread_km": round(spread),
    }


def longest_streak(days: Iterable[date]) -> dict[str, Any] | None:
    ordered = sorted(set(days))
    if not ordered:
        return None
    best_start = best_end = start = prev = ordered[0]
    for day in ordered[1:]:
        if day - prev != timedelta(days=1):
            start = day
        prev = day
        if (prev - start) > (best_end - best_start):
            best_start, best_end = start, prev
    return {
        "days": (best_end - best_start).days + 1,
        "start": best_start.isoformat(),
        "end": best_end.isoformat(),
    }


def _totals(runs: list[Run]) -> dict[str, Any]:
    km = sum(r.km for r in runs)
    moving = sum(r.moving_s for r in runs)
    hr_time = sum(r.moving_s for r in runs if r.hr_avg)
    hr_avg = (
        sum(r.hr_avg * r.moving_s for r in runs if r.hr_avg) / hr_time if hr_time else None
    )
    return {
        "runs": len(runs),
        "km": round(km, 1),
        "moving_s": moving,
        "elevation_m": round(sum(r.elevation_m for r in runs)),
        "calories": round(sum(r.calories or 0 for r in runs)),
        "active_days": len({r.local.date() for r in runs}),
        "avg_pace_s": _round(moving / km if km else None),
        "avg_hr": _round(hr_avg, 0),
        "races": sum(1 for r in runs if r.is_race),
    }


def place_labeller(runs: list[Run], place_names: list[tuple[float, float, str]] | None):
    """A function giving the place name (e.g. "Sydney") for a point, across all years."""
    places = [p for p in build_places(runs, place_names) if p["label"]]

    def label(lat: float | None, lng: float | None) -> str | None:
        if lat is None or lng is None:
            return None
        near = [(haversine_km((p["lat"], p["lng"]), (lat, lng)), p["label"]) for p in places]
        near = [n for n in near if n[0] <= PLACE_RADIUS_KM]
        return min(near)[1] if near else None

    return label


def _race_payload(race: Run, history: list[Run], label=None) -> dict[str, Any]:
    """Describe one race, compared with earlier races of the same category."""
    category = race_category(race.km)
    earlier = [
        r
        for r in history
        if r.is_race and r.local < race.local and race_category(r.km) == category
    ]
    previous = max(earlier, key=lambda r: r.local) if earlier else None
    best_before = min(earlier, key=lambda r: r.race_time_s) if earlier else None
    payload = run_payload(race)
    payload.update(
        {
            "category": category,
            "time_s": race.race_time_s,
            "hr_max": _round(race.hr_max, 0),
            "achievements": race.achievements,
            "first_time": previous is None,
            "is_pb": best_before is None or race.race_time_s < best_before.race_time_s,
            "previous": None
            if previous is None
            else {
                "name": previous.name,
                "date": previous.local.date().isoformat(),
                "time_s": previous.race_time_s,
                "delta_s": race.race_time_s - previous.race_time_s,
            },
            "previous_best_s": best_before.race_time_s if best_before else None,
            "previous_best": None
            if best_before is None
            else {
                "name": best_before.name,
                "date": best_before.local.date().isoformat(),
                "time_s": best_before.race_time_s,
                "place": label(best_before.lat, best_before.lng) if label else None,
                "lat": best_before.lat,
                "lng": best_before.lng,
            },
        }
    )
    return payload


DISTANCE_BAND_KM = 5
DISTANCE_BANDS_TO_KM = 40  # 5 km bands up to here, then "40+"
ULTRA_KM = 45


def distance_bands(runs: list[Run]) -> list[dict[str, Any]]:
    """Runs grouped by length: 0-5, 5-10, ... 35-40 km, then 40+ (marathons).

    Runs over 45 km get their own "ultra" band, but only when there are any.
    """
    edges = list(range(0, DISTANCE_BANDS_TO_KM + 1, DISTANCE_BAND_KM))
    bands = [
        {"key": f"{lo}-{lo + DISTANCE_BAND_KM}", "min_km": lo, "max_km": lo + DISTANCE_BAND_KM, "runs": 0, "km": 0.0}
        for lo in edges[:-1]
    ]
    bands.append({"key": f"{DISTANCE_BANDS_TO_KM}+", "min_km": DISTANCE_BANDS_TO_KM, "max_km": ULTRA_KM, "runs": 0, "km": 0.0})
    ultra = {"key": "ultra", "min_km": ULTRA_KM, "max_km": None, "runs": 0, "km": 0.0}
    for run in runs:
        if run.km >= ULTRA_KM:
            band = ultra
        else:
            band = bands[min(int(run.km // DISTANCE_BAND_KM), len(bands) - 1)]
        band["runs"] += 1
        band["km"] += run.km
    if ultra["runs"]:
        bands.append(ultra)
    for band in bands:
        band["km"] = round(band["km"], 1)
    return bands


def hours_of_day(runs: list[Run]) -> list[dict[str, Any]]:
    """Runs by local start hour, 0-23."""
    counts = Counter(r.local.hour for r in runs)
    km: dict[int, float] = defaultdict(float)
    for r in runs:
        km[r.local.hour] += r.km
    return [{"hour": h, "runs": counts.get(h, 0), "km": round(km.get(h, 0.0), 1)} for h in range(24)]


def _biggest_week(runs: list[Run]) -> dict[str, Any] | None:
    weeks: dict[date, list[Run]] = defaultdict(list)
    for run in runs:
        day = run.local.date()
        weeks[day - timedelta(days=day.weekday())].append(run)
    if not weeks:
        return None
    start, week_runs = max(weeks.items(), key=lambda item: sum(r.km for r in item[1]))
    return {
        "start": start.isoformat(),
        "km": round(sum(r.km for r in week_runs), 1),
        "runs": len(week_runs),
    }


def weekly_summary(year: int, runs_all: list[Run], as_of: date | None) -> dict[str, Any] | None:
    """Average km a week and how many Monday-to-Sunday weeks had a run, over the year so far.

    Counts from the first run ever if that was this year, so weeks before any records don't drag it down.
    """
    runs = [r for r in runs_all if r.local.year == year]
    if not runs:
        return None
    first = max(date(year, 1, 1), min(r.local.date() for r in runs_all))
    last = min(date(year, 12, 31), max([r.local.date() for r in runs] + ([as_of] if as_of else [])))

    def monday(day: date) -> date:
        return day - timedelta(days=day.weekday())

    return {
        "average_km": round(sum(r.km for r in runs) / max(1.0, ((last - first).days + 1) / 7), 1),
        "average_runs": round(len(runs) / max(1.0, ((last - first).days + 1) / 7), 1),
        "active": len({monday(r.local.date()) for r in runs}),
        "total": (monday(last) - monday(first)).days // 7 + 1,
    }


def _time_of_day(hour: int) -> str:
    for label, low, high in TIME_OF_DAY:
        if low <= hour < high:
            return label
    return "evening"


LONG_RUN_KM = 20.0


def long_runs(runs: list[Run]) -> int:
    return sum(1 for r in runs if r.km > LONG_RUN_KM)


def _into_day(moment: datetime) -> int:
    """Minutes into the day, which starts at 4am here, so a run just after midnight is a late one."""
    return ((moment.hour - 4) % 24) * 60 + moment.minute


def latest_finish(runs: list[Run]) -> str | None:
    """The latest time of day a run ended, as "HH:MM"."""
    if not runs:
        return None
    last = max(runs, key=lambda r: _into_day(r.local) + (r.elapsed_s or r.moving_s) / 60)
    return (last.local + timedelta(seconds=last.elapsed_s or last.moving_s)).strftime("%H:%M")


def standout_runs(runs: list[Run]) -> dict[str, Run | None]:
    """The year's longest, fastest, hilliest, earliest and latest runs."""
    outdoor_fast = [
        r for r in runs if r.km >= MIN_FASTEST_KM and r.type != "VirtualRun" and r.pace_s
    ]
    longest = max(runs, key=lambda r: r.km) if runs else None
    fastest = min(outdoor_fast, key=lambda r: r.pace_s or 0) if outdoor_fast else None
    hilliest = max(runs, key=lambda r: r.elevation_m) if runs else None

    earliest = min(runs, key=lambda r: _into_day(r.local)) if runs else None
    latest = max(runs, key=lambda r: _into_day(r.local)) if runs else None
    return {"longest": longest, "fastest": fastest, "hilliest": hilliest, "earliest": earliest, "latest": latest}


def previous_standouts(year: int, runs_all: list[Run]) -> dict[str, Any] | None:
    """The whole of ``year``'s standouts as bare figures, for the following year to be compared with."""
    runs = [r for r in runs_all if r.local.year == year]
    if not runs:
        return None
    best = standout_runs(runs)
    month_km: dict[int, float] = defaultdict(float)
    for r in runs:
        month_km[r.local.month] += r.km
    month = max(month_km, key=lambda m: month_km[m])
    weeks = weekly_summary(year, runs_all, date(year, 12, 31))
    week = _biggest_week(runs)
    streak = longest_streak(r.local.date() for r in runs)
    return {
        "longest_km": round(best["longest"].km, 2),
        "fastest_pace_s": best["fastest"].pace_s if best["fastest"] else None,
        "hilliest_m": round(best["hilliest"].elevation_m),
        "earliest": best["earliest"].local.strftime("%H:%M"),
        "latest": best["latest"].local.strftime("%H:%M"),
        "average_week_km": weeks["average_km"],
        "active_weeks": weeks["active"],
        "total_weeks": weeks["total"],
        "biggest_week_km": week["km"],
        "streak_days": streak["days"],
        "long_runs": long_runs(runs),
        "busiest_month": month,
        "busiest_month_km": round(month_km[month], 1),
    }


def build_wrapped(
    year: int,
    runs_all: list[Run],
    other_activities: list[tuple[str, int]],
    as_of: datetime | None,
    place_names: list[tuple[float, float, str]] | None = None,
) -> dict[str, Any]:
    """Build the full wrapped payload.

    ``runs_all`` holds runs from every year (needed for race history and the
    previous-year comparison). ``other_activities`` holds (type, moving seconds)
    for this year's non-run activities.
    """
    runs_all = infer_missing_locations(runs_all)
    labeller = place_labeller(runs_all, place_names)
    runs = sorted((r for r in runs_all if r.local.year == year), key=lambda r: r.local)
    previous_year = [r for r in runs_all if r.local.year == year - 1]

    months = []
    for month in range(1, 13):
        in_month = [r for r in runs if r.local.month == month]
        months.append(
            {
                "month": month,
                "km": round(sum(r.km for r in in_month), 1),
                "runs": len(in_month),
                "moving_s": sum(r.moving_s for r in in_month),
                "races": sum(1 for r in in_month if r.is_race),
            }
        )

    weekday_counts = Counter(r.local.weekday() for r in runs)
    weekday_km: dict[int, float] = defaultdict(float)
    for r in runs:
        weekday_km[r.local.weekday()] += r.km
    tod_counts = Counter(_time_of_day(r.local.hour) for r in runs)

    standout = standout_runs(runs)
    busiest_month = max(months, key=lambda m: m["km"]) if runs else None

    other: dict[str, dict[str, int]] = defaultdict(lambda: {"count": 0, "moving_s": 0})
    for activity_type, moving_s in other_activities:
        other[activity_type]["count"] += 1
        other[activity_type]["moving_s"] += moving_s or 0

    totals = _totals(runs)
    prev_totals = _totals(previous_year) if previous_year else None

    return {
        "year": year,
        "as_of": as_of.date().isoformat() if as_of else None,
        "runs": [run_payload(r) for r in runs],
        "months": months,
        "totals": totals,
        "previous_year": prev_totals,
        # [date, km] for each of last year's runs, for the day-by-day race against it.
        "previous_days": [
            [r.local.date().isoformat(), round(r.km, 2)] for r in sorted(previous_year, key=lambda r: r.local)
        ],
        "races": [_race_payload(r, runs_all, labeller) for r in runs if r.is_race],
        "previous_highlights": previous_standouts(year - 1, runs_all),
        "highlights": {
            "longest_run": run_payload(standout["longest"]) if standout["longest"] else None,
            "fastest_run": run_payload(standout["fastest"]) if standout["fastest"] else None,
            "hilliest_run": run_payload(hilliest) if (hilliest := standout["hilliest"]) and hilliest.elevation_m > 0 else None,
            "earliest_run": run_payload(standout["earliest"]) if standout["earliest"] else None,
            "latest_run": run_payload(standout["latest"]) if standout["latest"] else None,
            "latest_finish": latest_finish(runs),
            "long_runs": long_runs(runs),
            "busiest_month": busiest_month,
            "biggest_week": _biggest_week(runs),
            "longest_streak": longest_streak(r.local.date() for r in runs),
            "weeks": weekly_summary(year, runs_all, as_of.date() if as_of else None),
            "weekdays": [
                {"day": d, "runs": weekday_counts.get(d, 0), "km": round(weekday_km.get(d, 0), 1)}
                for d in range(7)
            ],
            "time_of_day": [
                {"slot": label, "runs": tod_counts.get(label, 0)} for label, _, _ in TIME_OF_DAY
            ],
            "hours": hours_of_day(runs),
            "distance_bands": distance_bands(runs),
        },
        "places": (places := build_places(runs, place_names)),
        "journey": build_journey(runs),
        "top_cities": top_cities(places),
        "geo": geo_summary(places),
        "other_activities": sorted(
            ({"type": t, **v} for t, v in other.items()),
            # By whole hours, as they're shown. Between two that show the same, the one done more often comes first.
            key=lambda item: (int(item["moving_s"] / 3600 + 0.5), item["count"], item["moving_s"]),
            reverse=True,
        ),
    }


def load_year_activities(
    db: Session, athlete_id: Any, year: int
) -> tuple[list[Run], list[tuple[str, int]], datetime | None]:
    """Load runs (all years) and this year's non-run activities for an athlete."""
    rows = db.query(Activity).filter(Activity.athlete_id == athlete_id).all()
    locations = {
        loc.activity_id: (loc.lat, loc.lng)
        for loc in db.query(ActivityLocation)
        .join(Activity, Activity.id == ActivityLocation.activity_id)
        .filter(Activity.athlete_id == athlete_id, ActivityLocation.has_gps.is_(True))
    }
    runs: list[Run] = []
    other: list[tuple[str, int]] = []
    latest: datetime | None = None
    for row in rows:
        latest = row.started_at if latest is None or row.started_at > latest else latest
        run = to_run(row, locations.get(row.id))
        if run is not None:
            runs.append(run)
        elif row.activity_type and local_start(row).year == year:
            other.append((row.activity_type, row.moving_time_seconds or row.elapsed_time_seconds or 0))
    return runs, other, latest


def load_tracks(db: Session, athlete_id: Any) -> dict[str, str]:
    rows = (
        db.query(ActivityLocation.activity_id, ActivityLocation.track)
        .join(Activity, Activity.id == ActivityLocation.activity_id)
        .filter(Activity.athlete_id == athlete_id, ActivityLocation.track.is_not(None))
    )
    return {str(activity_id): track for activity_id, track in rows}


def run_years(db: Session, athlete_id: Any) -> list[int]:
    years = (
        db.query(extract("year", Activity.started_at))
        .filter(Activity.athlete_id == athlete_id, Activity.activity_type.in_(RUN_TYPES))
        .distinct()
        .all()
    )
    return sorted((int(y[0]) for y in years), reverse=True)
