import unittest
from datetime import datetime, timedelta

from app.wrapped.ground import ground_summary
from app.wrapped.share import public_payload
from app.wrapped.service import Run
from app.wrapped.tracks import encode

LAT, LNG = -37.81, 144.96
KM = 1 / 111.195


def road(north_km, start_km=0.0, east_km=0.0, wobble=0.0):
    """A straight road running north."""
    lng = LNG + (east_km * KM + wobble) / 0.79
    return encode([(LAT + start_km * KM, lng), (LAT + (start_km + north_km) * KM, lng)])


def run(i, km, year=2026, lat=LAT, lng=LNG, race=False):
    return Run(id=f"{year}-{i}", local=datetime(year, 3, 1, 8) + timedelta(days=i), name=f"Run {i}", type="Run", km=km,
               moving_s=3600, elapsed_s=3600, elevation_m=0, hr_avg=None, hr_max=None, calories=None,
               is_race=race, achievements=0, lat=lat, lng=lng)


class GroundTests(unittest.TestCase):
    def test_new_and_repeated(self):
        runs = [run(0, 5, 2025)] + [run(i, 5) for i in range(5)] + [run(5, 8)]
        tracks = {r.id: road(5, wobble=i * 1e-5) for i, r in enumerate(runs)} | {"2026-5": road(8)}
        g = ground_summary(2026, runs, tracks)
        self.assertAlmostEqual(g["new_km"], 3, delta=0.15)  # only the last 3 km of the longer run
        self.assertAlmostEqual(g["previous_new_km"], 5, delta=0.1)
        self.assertEqual((g["best"]["name"], g["tracked_runs"], g["new_places"]), ("Run 5", 6, []))

    def test_new_city_and_gps_jumps(self):
        runs = [run(0, 5, 2025)] + [run(i, 5) for i in range(5)] + [run(6, 5, lat=LAT + 5)]
        tracks = {r.id: road(5) for r in runs[:-1]} | {"2026-6": road(5, start_km=5 * 111.195)}
        g = ground_summary(2026, runs, tracks)
        self.assertEqual(g["new_places"], [1])
        self.assertAlmostEqual(g["new_km"], 5, delta=0.1)
        jumpy = ground_summary(2026, runs + [run(7, 5)], tracks | {"2026-7": road(30, east_km=2)})
        self.assertEqual(jumpy["new_km"], g["new_km"])  # a 30 km track for a 5 km run is ignored

    def test_every_run_on_new_ground_is_green_but_counts_once(self):
        # A new city: later runs overlap the first, wander off it a little, and turn back.
        runs = [run(0, 5, 2025, lat=LAT + 5)] + [run(i, 5) for i in range(6)]
        there_and_back = encode([(LAT, LNG), (LAT + 5 * KM, LNG), (LAT, LNG)])
        tracks = {r.id: road(5, east_km=i * 0.01) for i, r in enumerate(runs)}
        tracks |= {"2025-0": road(5, start_km=5 * 111.195), "2026-3": there_and_back, "2026-4": road(0.1, 5.02)}
        runs[4] = run(3, 10)
        (city,) = ground_summary(2026, runs, tracks)["explored"]
        self.assertEqual(len(city["fresh"]), 6)  # all of every run, even the 100 m one
        self.assertAlmostEqual(city["new_km"], 5.1, delta=0.15)

    def test_next_street_is_new(self):
        runs = [run(0, 5, 2025)] + [run(i, 5) for i in range(5)]
        tracks = {r.id: road(5, east_km=0.05) for r in runs} | {"2025-0": road(5)}
        self.assertAlmostEqual(ground_summary(2026, runs, tracks)["new_km"], 5, delta=0.1)
        wander = {r.id: road(5, east_km=0.02) for r in runs} | {"2025-0": road(5)}
        self.assertEqual(ground_summary(2026, runs, wander)["new_km"], 0)

    def test_crossing_an_old_route_leaves_no_gap(self):
        runs = [run(0, 5, 2025)] + [run(i, 5) for i in range(5)]
        across = encode([(LAT + KM, LNG - 1 * KM / 0.79), (LAT + KM, LNG + 1 * KM / 0.79)])
        (city,) = ground_summary(2026, runs, {r.id: across for r in runs} | {"2025-0": road(5)})["explored"]
        self.assertEqual(len(city["fresh"]), 5)
        self.assertAlmostEqual(city["new_km"], 2, delta=0.05)

    def test_a_run_shifted_by_the_gps_is_not_new(self):
        def bends(east_m=0.0, side=1):
            # A trail that winds; a real path on the other side of a creek wouldn't mirror it exactly.
            turn = [(i * 0.25, side * 0.15 * (i % 3)) for i in range(25)]
            return encode([(LAT + n * KM, LNG + (e + east_m / 1000) * KM / 0.79) for n, e in turn])

        runs = [run(0, 7, 2025)] + [run(i, 7) for i in range(6)]
        tracks = {r.id: bends() for r in runs} | {"2026-5": bends(100)}
        self.assertEqual(ground_summary(2026, runs, tracks)["new_km"], 0)
        other_side = ground_summary(2026, runs, tracks | {"2026-5": bends(100, side=-1)})
        self.assertGreater(other_side["new_km"], 3)

    def test_too_few_runs(self):
        self.assertIsNone(ground_summary(2026, [run(0, 5)], {"2026-0": road(5)}))

    def test_hidden_from_links_without_maps(self):
        payload = {"places": [], "intensity": [], "top_cities": [0], "ground": True}
        self.assertFalse(public_payload(payload, False)["ground"])
        self.assertTrue(public_payload(payload, True)["ground"])
