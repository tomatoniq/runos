import unittest
from datetime import datetime, timedelta

from app.wrapped.service import Run, city_routes
from app.wrapped.tracks import PRIVACY_TRIM_M, compact_track, decode, encode, metres, simplify, without_scraps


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
    def test_floating_scraps_are_dropped(self):
        def piece(start_m, length_m):
            return encode([(50 + start_m / 111_195, 30.0), (50 + (start_m + length_m) / 111_195, 30.0)])

        main, dot, across_a_gap, long = piece(0, 5000), piece(5500, 30), piece(5050, 200), piece(6000, 900)
        self.assertEqual(without_scraps([main, dot]), [main])
        self.assertEqual(without_scraps([main, across_a_gap]), [main, across_a_gap])
        self.assertEqual(without_scraps([main, long]), [main, long])
        self.assertEqual(without_scraps([dot]), [dot])

    def test_polyline_known_value_and_round_trip(self):
        points = [(38.5, -120.2), (40.7, -120.95), (43.252, -126.453)]
        self.assertEqual(encode(points), "_p~iF~ps|U_ulLnnqC_mqNvxq`@")
        self.assertEqual(decode(encode(points)), points)

    def test_simplify_keeps_corners_only(self):
        corner = [(0.0, i * 1e-4) for i in range(50)] + [(i * 1e-4, 49e-4) for i in range(1, 50)]
        self.assertEqual(simplify(corner), [corner[0], corner[49], corner[-1]])

    def test_everyday_runs_hide_start_and_finish(self):
        raw = line(-37.8, 144.9)
        out_and_back = raw + raw[::-1]
        home = tuple(raw[0])
        for part in compact_track({"latlngs": out_and_back}, is_race=False).split():
            for p in decode(part):
                self.assertGreater(metres(home, p), PRIVACY_TRIM_M - 2)

    def test_races_are_kept_whole(self):
        raw = line(-37.8, 144.9)
        points = decode(compact_track({"latlngs": raw}, is_race=True))
        self.assertAlmostEqual(points[0][0], raw[0][0], places=4)
        self.assertAlmostEqual(points[-1][0], raw[-1][0], places=4)

    def test_glitch_jumps_split_the_line(self):
        raw = line(-12.0, -77.0, 30) + line(50.4, 30.5, 200)
        self.assertEqual(len(compact_track({"latlngs": raw}, is_race=True).split()), 2)

    def test_too_short_or_empty(self):
        self.assertEqual(compact_track({"latlngs": line(0, 0, 10)}, is_race=False), "")
        self.assertEqual(compact_track({"latlngs": None}, is_race=True), "")


class CityRouteTests(unittest.TestCase):
    def test_only_cities_over_ten_runs_with_races_marked(self):
        runs = [run(i, 50.44, 30.55, race=i == 3) for i in range(11)] + [run(20 + i, 47.8, 13.0) for i in range(10)]
        here, lima = encode([(50.44, 30.55), (50.45, 30.55)]), encode([(-12.0, -77.0), (-12.1, -77.0)])
        tracks = {f"r{i}": here for i in range(10)} | {"r10": lima}
        (city,) = city_routes(2026, runs, tracks)
        self.assertEqual(city["place"], 0)
        self.assertEqual(len(city["routes"]), 10)  # the wrong-continent track is dropped
        self.assertEqual([r["race"] for r in city["routes"] if r["race"]], ["Run 3"])
