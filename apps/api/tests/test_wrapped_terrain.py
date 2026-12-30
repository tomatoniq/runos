import re
import struct
import unittest
import zlib
from datetime import datetime
from types import SimpleNamespace
from unittest.mock import patch

import numpy as np
import requests
from shapely.geometry import LineString, box

from app.wrapped.cities import CITIES, city_in, surveyed
from app.wrapped.terrain import HEART_M, _heart, beside_the_run, _name, _out_of_date, _patiently, _version, run_along, _building_filter, _elements, _storeys, _taller, around, bridges, biggest_trail_run, build_scene, course, read_png


def png(image: np.ndarray, kinds) -> bytes:
    height, width, channels = image.shape
    flat, lines, above = image.reshape(height, -1).astype(int), [], np.zeros(width * channels, int)
    for y in range(height):
        row, kind = flat[y], kinds[y % len(kinds)]
        left = np.concatenate([np.zeros(channels, int), row[:-channels]])
        corner = np.concatenate([np.zeros(channels, int), above[:-channels]])
        p = left + above - corner
        a, b, c = abs(p - left), abs(p - above), abs(p - corner)
        guess = [0, left, above, (left + above) // 2, np.where((a <= b) & (a <= c), left, np.where(b <= c, above, corner))][kind]
        lines.append(bytes([kind]) + ((row - guess) % 256).astype(np.uint8).tobytes())
        above = row
    chunk = lambda k, d: struct.pack(">I", len(d)) + k + d + struct.pack(">I", zlib.crc32(k + d))  # noqa: E731
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(b"".join(lines))) + chunk(b"IEND", b"")


class TerrainTests(unittest.TestCase):
    def test_reads_every_kind_of_line(self):
        image = np.random.default_rng(1).integers(0, 256, (10, 7, 3), dtype=np.uint8)
        np.testing.assert_array_equal(read_png(png(image, [0, 1, 2, 3, 4])), image)

    def test_course_is_even_and_ends_on_the_official_climb(self):
        n = 4000
        streams = {
            "distance": [i * 2.5 for i in range(n)],
            "time": list(range(n)),
            "latlng": [[-36 - i * 2e-5, 148.0] for i in range(n)],
            "altitude": [1000 + 100 * np.sin(i / 200) for i in range(n)],
            "heartrate": [None if i % 50 == 0 else 150 for i in range(n)],
        }
        points = course(streams, 750)
        self.assertEqual(points[0][2], 0)
        self.assertEqual(points[-1][2], round(2.5 * (n - 1)))
        self.assertEqual(points[-1][3], n - 1)
        self.assertEqual(points[-1][6], 750)
        self.assertTrue(all(p[5] == 150 for p in points))
        self.assertTrue(all(a[6] <= b[6] for a, b in zip(points, points[1:])))
        far = {"distance": list(range(0, 20_000, 4)), "time": list(range(5000)), "latlng": [[50 + i / 1e5, 30.5] for i in range(5000)]}
        self.assertEqual((len(course(far, 0)), len(course(far, 0, trail=False))), (1800, 3600))  # a long run in town keeps its corners
        self.assertEqual(course({"distance": [1], "time": [1], "latlng": [[1, 1]]}, 1), [])

    def test_box_has_room_and_isnt_a_sliver(self):
        south, west, north, east = around([(-36.0, 148.0), (-36.2, 148.0)])
        self.assertLess(south, -36.2)
        self.assertGreater(north, -36.0)
        self.assertGreater(east - west, 0.15)

    def test_buildings_are_as_tall_as_mapped_or_a_fair_guess(self):
        self.assertEqual(_storeys({"building": "yes", "height": "12 m"}, 500), 12)
        self.assertEqual(_storeys({"building": "yes", "building:levels": "5"}, 500), 16)
        self.assertEqual(_storeys({"building": "garage", "height": "tall"}, 500), 3)
        self.assertEqual(_storeys({"building": "apartments"}, 900), 16)

    def test_draws_streets_in_town_and_country_in_the_hills(self):
        points = [[-37.80, 144.9, 0, 0, 1, 1, 0], [-37.79, 144.9, 1000, 1, 1, 1, 0]]
        flat, hilly = np.zeros((4, 4)), np.array([[0.0, 900.0]] * 2)
        with patch("app.wrapped.terrain.town", return_value={"roads": []}) as town, patch("app.wrapped.terrain.surroundings", return_value={"streams": []}):
            with patch("app.wrapped.terrain.heights", return_value=flat):
                self.assertEqual(build_scene(points, trail=False)["kind"], "town")
                self.assertTrue(town.call_args[0][2])  # close enough for every street
                build_scene([points[0], [-37.6, 144.9, 20000, 1, 1, 1, 0]], trail=False)
                self.assertFalse(town.call_args[0][2])
                self.assertEqual(build_scene(points, trail=True)["kind"], "trail")
            with patch("app.wrapped.terrain.heights", return_value=hilly):
                self.assertEqual(build_scene(points, trail=False)["kind"], "trail")
        self.assertEqual(build_scene([], trail=True), {})

    def test_the_run_goes_over_the_bridges_it_ran_along_and_not_the_ones_it_passed_under(self):
        metre = 1 / 111_195
        east = lambda m, n: (m * metre, n * metre)  # noqa: E731
        along = [LineString([east(200, 0), east(300, 0)]), LineString([east(300, 0), east(420, 0)])]  # one bridge, in two pieces
        across = [LineString([east(600, -80), east(600, 80)])]
        points = [[(5 if i % 2 else -5) * metre * 0.2, i * 10 * metre, i * 10, i, None, None, 0] for i in range(100)]
        found = bridges({(0, "Long"): along, (0, "High"): across}, {(0, "Long"): "arch"}, points, 1.0, True)
        self.assertEqual(len(found["bridges"]), 2)
        self.assertEqual(found["bridges"][0][1:], [14.0, "arch"])
        (first, last, which), = found["over"]
        self.assertEqual(which, 0)
        self.assertTrue(18 <= first <= 20 and 42 <= last <= 44)
        self.assertEqual([n for n, _ in found["names"]], ["Long"])

    def test_a_city_gives_only_the_buildings_that_stand_out(self):
        answer = lambda *totals: [{"type": "count", "tags": {"total": str(n)}} for n in totals]  # noqa: E731
        with patch("app.wrapped.terrain._overpass", return_value=answer(400, 60, 7, 1)):
            self.assertEqual(_building_filter("(1,2,3,4)"), "")
        with patch("app.wrapped.terrain._overpass", return_value=answer(90000, 12000, 800, 90)):
            chosen = re.search(r'~"(.*)"', _building_filter("(1,2,3,4)")).group(1)
            self.assertEqual([n for n in (1, 7, 8, 9, 10, 25, 88) if re.fullmatch(chosen, str(n))], [8, 9, 10, 25, 88])
        with patch("app.wrapped.terrain._overpass", return_value=answer(90000, 90000, 90000, 90000)):
            self.assertIsNone(_building_filter("(1,2,3,4)"))
        self.assertEqual([n for n in (9, 14, 15, 19, 20, 108) if re.fullmatch(re.search(r'~"(.*)"', _taller(15)).group(1), str(n))], [15, 19, 20, 108])

    def test_waits_when_the_open_map_is_busy(self):
        busy, wrong = (requests.HTTPError(response=SimpleNamespace(status_code=code)) for code in (429, 400))
        with patch("app.wrapped.terrain.time.sleep") as sleep:
            with patch("app.wrapped.terrain._overpass", side_effect=[busy, ["found"]]):
                self.assertEqual(_patiently("q"), ["found"])
            sleep.assert_called_once_with(12)
            for error, times in ((busy, 3), (wrong, 1)):  # not for ever, and not when it's the question that's wrong
                with patch("app.wrapped.terrain._overpass", side_effect=error) as ask, self.assertRaises(requests.HTTPError):
                    _patiently("q")
                self.assertEqual(ask.call_count, times)

    def test_only_a_big_place_is_asked_for_in_layers(self):
        layers = ["buildings;", "streets;", "water;"]
        way = lambda i: {"type": "way", "id": i}  # noqa: E731
        ids = lambda big, layers=layers: [el["id"] for el in _elements(layers, big)]  # noqa: E731
        with patch("app.wrapped.terrain._overpass", side_effect=lambda q: [way(1), way(2)]) as ask:
            self.assertEqual(ids(False), [1, 2])
            self.assertIn("(buildings;streets;water;);", ask.call_args.args[0])
            self.assertEqual(ask.call_count, 1)
        with patch("app.wrapped.terrain._overpass", side_effect=[[way(1), way(2)], [way(2), way(3)]]) as ask:
            self.assertEqual(ids(True, ["", *layers[1:]]), [1, 2, 3])  # nothing to ask of an empty one, and nothing twice
        with patch("app.wrapped.terrain.time.sleep"):
            with patch("app.wrapped.terrain._overpass", side_effect=[[way(1)], ValueError("busy"), [way(2)], [way(3)]]):
                self.assertEqual(ids(True), [1, 2, 3])
            with patch("app.wrapped.terrain._overpass", side_effect=ValueError("busy")), self.assertRaises(ValueError):
                ids(True)  # no map at all, over one with no streets

    def test_a_surveyed_city_takes_the_place_of_what_the_map_has_of_it(self):
        south, west, north, east = whole = (-37.9, 144.9, -37.78, 145.0)
        at = lambda lat, lng, m: box(lng - m / 88_000, lat - m / 111_000, lng + m / 88_000, lat + m / 111_000)  # noqa: E731
        rialto, park, newer = (at(-37.8188, 144.9577, 12), 251.0, 0.0, False), (at(-37.85, 144.97, 10), 12.0, 0.0, False), (at(-37.8077, 144.96055, 6), 400.0, 0.0, False)
        kept, survey = surveyed(whole, [rialto, park, newer])
        self.assertEqual(kept, [park, newer])  # one the survey has, one outside it, and one built since
        self.assertGreater(len(survey), 6000)
        self.assertTrue(all(top > start for _, top, start, _, _ in survey))
        self.assertAlmostEqual(max(b[1] for b in survey), 316, delta=2)  # Australia 108
        self.assertEqual(surveyed((50.4, 30.4, 50.5, 30.6), [park]), ([park], []))
        # Only a map with one on it is put together again.
        self.assertEqual((city_in(whole), city_in((-33.9, 151.1, -33.8, 151.3)), set(CITIES)), ("melbourne", None, {"melbourne"}))
        here, across = [[50.45, 30.5], [50.46, 30.51]], [[50.4, 30.4], [50.5, 30.6]]
        self.assertTrue(_out_of_date({"kind": "town", "version": 7, "bounds": list(whole), "points": here}))
        self.assertFalse(_out_of_date({"kind": "town", "version": 10, "bounds": [-33.9, 151.1, -33.8, 151.3], "points": here}))
        self.assertTrue(_out_of_date({"kind": "town", "version": 10, "bounds": [-33.9, 151.1, -33.8, 151.3], "points": across}))  # its middle is in full now

    def test_names_the_beaches_it_went_along(self):
        run = [[-37.86 - i * 1e-4, 144.97, i * 11] for i in range(200)]
        strip = lambda name, lng, **more: {"type": "way", "tags": {"natural": "beach", "name": name, **more}, "geometry": [{"lat": -37.862 - i * 1e-3, "lon": lng} for i in range(4)]}  # noqa: E731
        named = beside_the_run([strip("St Kilda Beach", 144.969), strip("St Kilda Beach", 144.968), strip("Far Beach", 144.95)], run, False)
        self.assertEqual([(b["name"], b["lng"], b["kind"]) for b in named], [("St Kilda Beach", 144.969, "beach")])

    def test_names_in_ukraine_are_in_ukrainian(self):
        street = {"name": "вулиця Лесі Українки", "name:en": "Lesi Ukrainky Street"}
        self.assertEqual((_name(street, True), _name(street)), ("вулиця Лесі Українки", "Lesi Ukrainky Street"))
        self.assertEqual(_name({"name": "Крещатик", "name:uk": "Хрещатик", "name:en": "Khreshchatyk"}, True), "Хрещатик")
        # Over the border, on the same map or near it.
        self.assertEqual(_name({"name": "Rzeszów", "name:uk": "Ряшів", "name:en": "Rzeszow"}, True), "Rzeszow")
        self.assertEqual(_version([50.4, 30.4, 50.5, 30.6], [[50.45, 30.5], [50.46, 30.51]]), 13)

    def test_only_streets_run_along_are_named(self):
        m = 1 / 111_195
        run = [[i * 12 * m, 0.0, i * 12] for i in range(100)]  # north for 1.2 km
        line = lambda *p: LineString([(x * m, y * m) for x, y in p])  # noqa: E731
        streets = {
            "Under it": [line((4, -50), (4, 700)), line((4, 700), (4, 1300))],
            "Beside it": [line((13, -50), (13, 1300))],  # near enough, but there's a nearer one
            "Over it": [line((-400, 600), (400, 600))],
            "Off it": [line((40, 0), (40, 1200))],
        }
        went = run_along(run, streets, 1.0)
        self.assertEqual(set(went), {"Under it"})
        self.assertAlmostEqual(went["Under it"][0], 1200, delta=15)
        self.assertAlmostEqual(went["Under it"][1].x, 0)  # its name goes on the run
        self.assertEqual(run_along(run, {}, 1.0), {})

    def test_a_citys_middle_is_where_its_towers_stand_together(self):
        kx = float(np.cos(np.radians(-33.87)))
        at = lambda lat, lng, h: (box(lng - 1e-4, lat - 1e-4, lng + 1e-4, lat + 1e-4), h, 0.0, False)  # noqa: E731
        city = [at(-33.866 + i * 1e-3, 151.208 + j * 1e-3, 150.0) for i in range(4) for j in range(4)]
        apart = [at(-33.80 - i * 0.02, 151.10, 240.0) for i in range(3)]  # taller, but on their own
        south, west, north, east = _heart(city + apart, kx)
        self.assertTrue(-33.868 < (south + north) / 2 < -33.862 and 151.207 < (west + east) / 2 < 151.212)
        self.assertAlmostEqual((north - south) * 111_195, 2 * HEART_M[0], delta=1)
        self.assertIsNone(_heart(city[:5] + apart, kx))

    def test_picks_the_longest_trail_run_of_the_year(self):
        run = lambda i, km, kind, year: SimpleNamespace(id=i, km=km, type=kind, local=datetime(year, 5, 1))  # noqa: E731
        runs = [run("a", 12, "TrailRun", 2025), run("b", 100, "TrailRun", 2025), run("c", 42, "Run", 2025), run("d", 200, "TrailRun", 2024), run("e", 3, "TrailRun", 2023)]
        self.assertEqual(biggest_trail_run(runs, 2025), "b")
        self.assertIsNone(biggest_trail_run(runs, 2023))
