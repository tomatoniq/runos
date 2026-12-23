import unittest
from datetime import datetime, timedelta

from app.wrapped.intensity import describe, intensity_summary, speed_histogram, split_speeds, split_zones, threshold_speed
from app.wrapped.service import Run


def run(i, year=2026, race=False, km=10.0, secs=3600):
    return Run(id=f"{year}-{i}", local=datetime(year, 1, 5, 8) + timedelta(days=i), name="Run", type="Run", km=km,
               moving_s=secs, elapsed_s=secs, elevation_m=0, hr_avg=None, hr_max=None, calories=None,
               is_race=race, achievements=0)


class SplitTests(unittest.TestCase):
    def test_heart_rate_zones(self):
        tops = [151, 160, 168, 178, 183, 189, 200]
        self.assertEqual(split_zones([1, 2, 3, 4, 5, 6, 7], tops, 179), [3, 7, 18])

    def test_power_zones_with_extra_entries(self):
        zones = [{"id": f"Z{i}", "secs": i} for i in range(1, 6)] + [{"id": "SS", "secs": 99}]
        self.assertEqual(split_zones(zones, [80, 90, 100, 115, 999], 100), [3, 3, 9])

    def test_missing(self):
        self.assertIsNone(split_zones(None, [1, 2], 100))
        self.assertIsNone(split_zones([0, 0], [80, 90], 100))
        self.assertIsNone(split_speeds({}, 4.0))

    def test_speeds(self):
        bins = speed_histogram([0, 1, 2, 3, 200], [3.0, 3.0, 3.7, 4.2, 3.0])
        self.assertEqual(sum(bins.values()), 13)  # the long gap counts as a pause
        self.assertEqual(split_speeds(bins, 4.0), [11, 1, 1])

    def test_kinds(self):
        self.assertEqual(describe([80, 5, 15])["kind"], "polarized")
        self.assertGreater(describe([80, 5, 15])["index"], 2)
        self.assertEqual(describe([70, 20, 10])["kind"], "pyramidal")
        self.assertEqual(describe([30, 60, 10])["kind"], "threshold")
        self.assertIsNone(describe([90, 10, 0])["index"])

    def test_threshold_from_races(self):
        self.assertAlmostEqual(threshold_speed([run(1, race=True, km=14.4, secs=3600)]), 4.0)
        self.assertIsNone(threshold_speed([run(1), run(2, race=True, km=42, secs=12000)]))


class SummaryTests(unittest.TestCase):
    def test_only_measures_with_enough_runs_and_previous_year(self):
        runs = [run(i) for i in range(12)] + [run(i, 2025) for i in range(12)]
        hr = {"icu_hr_zone_times": [60, 20, 10, 5, 5], "icu_hr_zones": [150, 160, 170, 178, 200], "lthr": 179}
        power = {"icu_zone_times": [1, 1, 1], "icu_power_zones": [80, 90, 100], "icu_ftp": 300}
        sources = {r.id: hr | (power if r.id == "2026-1" else {}) for r in runs}
        (entry,) = intensity_summary(2026, runs, sources, {})
        self.assertEqual((entry["key"], entry["runs"], entry["seconds"]), ("hr", 12, [960, 180, 60]))
        self.assertEqual(entry["months"][0], [960, 180, 60])
        self.assertEqual(entry["threshold"], [179, 179])
        self.assertEqual(entry["previous"]["seconds"], [960, 180, 60])
