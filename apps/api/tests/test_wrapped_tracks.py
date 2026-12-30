import unittest
from dataclasses import replace
from datetime import datetime, timedelta

from app.wrapped.service import Run, city_routes
from app.wrapped.tracks import compact_track, decode, encode, simplify


def line(lat, lng, n=200, step=0.0001):
    """A straight run north, ~11 m between points."""
    return [[lat + i * step, lng] for i in range(n)]


def run(i, lat, lng, race=False, km=10.0):
    return Run(
        id=f"r{i}", local=datetime(2026, 1, 1, 8) + timedelta(days=i), name=f"Run {i}", type="Run", km=km,
        moving_s=3000, elapsed_s=3000, elevation_m=0.0, hr_avg=None, hr_max=None, calories=None,
        is_race=race, achievements=0, lat=lat, lng=lng,
    )


class TrackTests(unittest.TestCase):
    def test_polyline_known_value_and_round_trip(self):
        points = [(38.5, -120.2), (40.7, -120.95), (43.252, -126.453)]
        self.assertEqual(encode(points), "_p~iF~ps|U_ulLnnqC_mqNvxq`@")
        self.assertEqual(decode(encode(points)), points)

    def test_simplify_keeps_corners_only(self):
        corner = [(0.0, i * 1e-4) for i in range(50)] + [(i * 1e-4, 49e-4) for i in range(1, 50)]
        self.assertEqual(simplify(corner), [corner[0], corner[49], corner[-1]])

    def test_routes_are_kept_whole(self):
        raw = line(-37.8, 144.9)
        points = decode(compact_track({"latlngs": raw}))
        self.assertAlmostEqual(points[0][0], raw[0][0], places=4)
        self.assertAlmostEqual(points[-1][0], raw[-1][0], places=4)

    def test_glitch_jumps_split_the_line(self):
        raw = line(-12.0, -77.0, 30) + line(50.4, 30.5, 200)
        self.assertEqual(len(compact_track({"latlngs": raw}).split()), 2)

    def test_empty(self):
        self.assertEqual(compact_track({"latlngs": line(0, 0, 1)}), "")
        self.assertEqual(compact_track({"latlngs": None}), "")


class CityRouteTests(unittest.TestCase):
    def test_only_cities_over_ten_runs_with_races_marked(self):
        runs = [run(i, 50.44, 30.55, race=i == 3) for i in range(11)] + [run(20 + i, 47.8, 13.0) for i in range(10)]
        here, lima = encode([(50.44, 30.55), (50.45, 30.55)]), encode([(-12.0, -77.0), (-12.1, -77.0)])
        tracks = {f"r{i}": here for i in range(10)} | {"r10": lima}
        (city,) = city_routes(2026, runs, tracks)
        self.assertEqual(city["place"], 0)
        self.assertEqual(len(city["routes"]), 10)  # the wrong-continent track is dropped
        self.assertEqual([r["race"] for r in city["routes"] if r["race"]], ["Run 3"])

    def test_earlier_years_routes_there_come_along(self):
        runs = [run(i, 50.44, 30.55) for i in range(11)]
        older = [replace(r, id=f"old{i}", local=r.local.replace(year=2025)) for i, r in enumerate(runs[:2])]
        later = [replace(runs[0], id="later", local=runs[0].local.replace(year=2027))]
        here, lima = encode([(50.44, 30.55), (50.45, 30.55)]), encode([(-12.0, -77.0), (-12.1, -77.0)])
        tracks = {r.id: here for r in runs + later} | {"old0": here, "old1": lima}
        (city,) = city_routes(2026, runs + older + later, tracks)
        self.assertEqual(city["before"], [here])
        self.assertEqual(city["before_since"], min(r.local.year for r in older))
        self.assertEqual(len(city["routes"]), 11)
