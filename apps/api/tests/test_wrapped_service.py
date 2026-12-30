import unittest
from datetime import date, datetime

from app.wrapped.service import Run, build_wrapped, distance_bands, hours_of_day, longest_streak, race_category, weekly_summary


def make_run(day: str, km: float, moving_s: int, *, race=False, name="Run", type_="Run", hour=7, elev=0.0):
    local = datetime.fromisoformat(f"{day}T{hour:02d}:00:00")
    return Run(
        id=f"{day}-{km}",
        local=local,
        name=name,
        type=type_,
        km=km,
        moving_s=moving_s,
        elapsed_s=moving_s,
        elevation_m=elev,
        hr_avg=150.0,
        hr_max=180.0,
        calories=500.0,
        is_race=race,
        achievements=0,
    )


class RaceCategoryTests(unittest.TestCase):
    def test_standard_distances(self):
        self.assertEqual(race_category(5.04), "5K")
        self.assertEqual(race_category(10.17), "10K")
        self.assertEqual(race_category(21.21), "Half Marathon")
        self.assertEqual(race_category(42.74), "Marathon")
        self.assertEqual(race_category(102.8), "Ultra")
        self.assertEqual(race_category(15.0), "15.0 km")


class StreakTests(unittest.TestCase):
    def test_weeks(self):
        # 1 January 2026 is a Thursday: up to Sunday 25 January is 25 days, touching 4 weeks.
        runs = [make_run(d, km, 3000) for d, km in (("2025-12-01", 10), ("2026-01-01", 10), ("2026-01-13", 10), ("2026-01-14", 30))]
        weeks = weekly_summary(2026, runs, date(2026, 1, 25))
        self.assertEqual((weeks["active"], weeks["total"]), (2, 4))
        self.assertEqual(weeks["average_km"], 14)
        # Records begin on 13 January: earlier weeks don't count.
        self.assertEqual(weekly_summary(2026, runs[2:], date(2026, 1, 25))["total"], 2)
        self.assertEqual(weekly_summary(2025, runs, date(2026, 1, 25))["total"], 5)  # a past year ends on 31 December
        self.assertIsNone(weekly_summary(2024, runs, None))

    def test_longest_streak_picks_longest_run_of_days(self):
        days = [date(2026, 1, d) for d in (1, 2, 5, 6, 7, 8, 20)]
        self.assertEqual(longest_streak(days), {"days": 4, "start": "2026-01-05", "end": "2026-01-08"})

    def test_empty(self):
        self.assertIsNone(longest_streak([]))


class BuildWrappedTests(unittest.TestCase):
    def setUp(self):
        self.runs = [
            make_run("2025-03-23", 10.04, 2704, race=True, name="10k 2025"),
            make_run("2025-06-01", 8.0, 2880),
            make_run("2026-01-03", 5.0, 1500),
            make_run("2026-01-04", 12.0, 3960, hour=18),
            make_run("2026-03-22", 10.14, 2478, race=True, name="10k 2026"),
            make_run("2026-03-23", 6.0, 1800, type_="VirtualRun"),
        ]
        self.wrapped = build_wrapped(2026, self.runs, [("WeightTraining", 3600)], None)

    def test_only_this_years_runs_in_order(self):
        dates = [r["date"][:10] for r in self.wrapped["runs"]]
        self.assertEqual(dates, ["2026-01-03", "2026-01-04", "2026-03-22", "2026-03-23"])

    def test_month_totals(self):
        months = {m["month"]: m for m in self.wrapped["months"]}
        self.assertEqual(months[1]["km"], 17.0)
        self.assertEqual(months[1]["runs"], 2)
        self.assertEqual(months[3]["races"], 1)
        self.assertEqual(months[2]["runs"], 0)
        self.assertEqual(len(self.wrapped["months"]), 12)

    def test_race_compared_with_previous_year(self):
        (race,) = self.wrapped["races"]
        self.assertEqual(race["category"], "10K")
        self.assertTrue(race["is_pb"])
        self.assertFalse(race["first_time"])
        self.assertEqual(race["previous"]["delta_s"], 2478 - 2704)

    def test_long_runs_and_latest_finish(self):
        runs = [
            make_run("2025-05-01", 25.0, 7200),
            make_run("2026-05-01", 20.0, 7200),  # not over 20
            make_run("2026-05-02", 21.0, 7200, hour=8),
            make_run("2026-05-03", 30.0, 9000, hour=22),  # until half past midnight
            make_run("2026-05-04", 5.0, 1800, hour=0),  # the small hours belong to the day before
        ]
        this_year = build_wrapped(2026, runs, [], None)
        self.assertEqual(this_year["highlights"]["long_runs"], 2)
        self.assertEqual(this_year["previous_highlights"]["long_runs"], 1)
        self.assertEqual(this_year["highlights"]["latest_finish"], "00:30")

    def test_standouts_of_the_year_before(self):
        before = self.wrapped["previous_highlights"]
        own = build_wrapped(2025, self.runs, [], datetime(2025, 12, 31))["highlights"]
        self.assertEqual(before["longest_km"], own["longest_run"]["km"])
        self.assertEqual(before["biggest_week_km"], own["biggest_week"]["km"])
        self.assertEqual(before["average_week_km"], own["weeks"]["average_km"])
        self.assertEqual(before["streak_days"], own["longest_streak"]["days"])
        self.assertEqual((before["busiest_month"], before["busiest_month_km"]), (own["busiest_month"]["month"], own["busiest_month"]["km"]))
        self.assertIsNone(build_wrapped(2025, self.runs, [], None)["previous_highlights"])

    def test_previous_days_for_the_year_race(self):
        self.assertEqual(self.wrapped["previous_days"], [["2025-03-23", 10.04], ["2025-06-01", 8.0]])
        self.assertEqual(build_wrapped(2025, self.runs, [], None)["previous_days"], [])

    def test_previous_best_details(self):
        (race,) = self.wrapped["races"]
        self.assertEqual(race["previous_best"]["date"], "2025-03-23")
        self.assertEqual(race["previous_best"]["time_s"], 2704)

    def test_first_race_is_pb_and_first_time(self):
        wrapped_2025 = build_wrapped(2025, self.runs, [], None)
        (race,) = wrapped_2025["races"]
        self.assertTrue(race["first_time"])
        self.assertTrue(race["is_pb"])
        self.assertIsNone(race["previous"])

    def test_fastest_excludes_virtual_and_short_runs(self):
        self.assertEqual(self.wrapped["highlights"]["fastest_run"]["name"], "10k 2026")

    def test_other_training_with_the_same_hours_goes_by_how_often(self):
        other = [("VirtualRide", 4700), ("Yoga", 1400), ("Yoga", 1500), ("Yoga", 1400), ("Hike", 9700), ("Walk", 200_000)]
        listed = [o["type"] for o in build_wrapped(2026, [], other, None)["other_activities"]]
        self.assertEqual(listed, ["Walk", "Hike", "Yoga", "VirtualRide"])

    def test_totals_and_previous_year(self):
        totals = self.wrapped["totals"]
        self.assertEqual(totals["runs"], 4)
        self.assertEqual(totals["races"], 1)
        self.assertEqual(self.wrapped["previous_year"]["runs"], 2)
        self.assertEqual(self.wrapped["other_activities"], [{"type": "WeightTraining", "count": 1, "moving_s": 3600}])

    def test_a_run_after_midnight_is_late_not_early(self):
        runs = self.runs + [make_run("2026-02-01", 5.0, 1500, hour=0, name="Night"), make_run("2026-02-02", 5.0, 1500, hour=5, name="Dawn")]
        highlights = build_wrapped(2026, runs, [], None)["highlights"]
        self.assertEqual((highlights["earliest_run"]["name"], highlights["latest_run"]["name"]), ("Dawn", "Night"))

    def test_streak_and_time_of_day(self):
        highlights = self.wrapped["highlights"]
        self.assertEqual(highlights["longest_streak"]["days"], 2)
        slots = {s["slot"]: s["runs"] for s in highlights["time_of_day"]}
        self.assertEqual(slots["morning"], 3)
        self.assertEqual(slots["evening"], 1)


class DistributionTests(unittest.TestCase):
    def test_distance_bands_edges_and_marathon_band(self):
        runs = [make_run("2026-01-01", km, 1000) for km in (3.0, 5.0, 9.99, 10.0, 21.1, 42.2, 44.9)]
        bands = {b["key"]: b["runs"] for b in distance_bands(runs)}
        self.assertEqual(list(bands), ["0-5", "5-10", "10-15", "15-20", "20-25", "25-30", "30-35", "35-40", "40+"])
        self.assertEqual(bands["0-5"], 1)
        self.assertEqual(bands["5-10"], 2)
        self.assertEqual(bands["10-15"], 1)
        self.assertEqual(bands["20-25"], 1)
        self.assertEqual(bands["40+"], 2)

    def test_ultra_band_only_when_present(self):
        bands = distance_bands([make_run("2026-01-01", 102.8, 60000)])
        self.assertEqual(bands[-1]["key"], "ultra")
        self.assertEqual(bands[-1]["runs"], 1)
        self.assertEqual(bands[-2]["runs"], 0)

    def test_hours(self):
        runs = [make_run("2026-01-01", 5, 1500, hour=6), make_run("2026-01-02", 10, 3000, hour=6), make_run("2026-01-03", 8, 2400, hour=18)]
        hours = hours_of_day(runs)
        self.assertEqual(len(hours), 24)
        self.assertEqual(hours[6], {"hour": 6, "runs": 2, "km": 15.0})
        self.assertEqual(hours[18]["runs"], 1)
        self.assertEqual(sum(h["runs"] for h in hours), 3)


if __name__ == "__main__":
    unittest.main()
