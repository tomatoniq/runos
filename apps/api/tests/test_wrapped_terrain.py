import struct
import unittest
import zlib
from datetime import datetime
from types import SimpleNamespace

import numpy as np

from app.wrapped.terrain import _storeys, around, biggest_trail_run, build_scene, course, read_png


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

    def test_a_marathon_across_a_city_is_too_much_to_draw(self):
        self.assertEqual(build_scene([[-37.8, 144.9, 0, 0, 1, 1, 0], [-37.7, 144.9, 1, 1, 1, 1, 0]], trail=False), {})
        self.assertEqual(build_scene([], trail=True), {})

    def test_picks_the_longest_trail_run_of_the_year(self):
        run = lambda i, km, kind, year: SimpleNamespace(id=i, km=km, type=kind, local=datetime(year, 5, 1))  # noqa: E731
        runs = [run("a", 12, "TrailRun", 2025), run("b", 100, "TrailRun", 2025), run("c", 42, "Run", 2025), run("d", 200, "TrailRun", 2024), run("e", 3, "TrailRun", 2023)]
        self.assertEqual(biggest_trail_run(runs, 2025), "b")
        self.assertIsNone(biggest_trail_run(runs, 2023))
