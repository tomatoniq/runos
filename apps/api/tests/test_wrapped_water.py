import unittest

from app.wrapped.tracks import decode
from app.wrapped.water import build_water, pick_centre

BOX = (0.0, 0.0, 1.0, 1.0)  # south, west, north, east


def geom(*points):
    return [{"lon": x, "lat": y} for x, y in points]


def way(points, **tags):
    return {"type": "way", "tags": tags, "geometry": geom(*points)}


SQUARE = [(0.2, 0.2), (0.4, 0.2), (0.4, 0.4), (0.2, 0.4), (0.2, 0.2)]


def lngs(ring):
    return [p[1] for p in decode(ring)]


class WaterTests(unittest.TestCase):
    def test_sea_is_right_of_the_coastline(self):
        north = build_water([way([(0.5, -0.1), (0.5, 0.6), (0.5, 1.1)], natural="coastline")], BOX)
        self.assertEqual(len(north["areas"]), 1)
        self.assertGreaterEqual(min(lngs(north["areas"][0][0])), 0.499)  # heading north: sea to the east
        south = build_water([way([(0.5, 1.1), (0.5, 0.6), (0.5, -0.1)], natural="coastline")], BOX)
        self.assertLessEqual(max(lngs(south["areas"][0][0])), 0.501)

    def test_island_in_the_sea_is_a_hole(self):
        # Counter-clockwise island: land on the left, sea outside.
        elements = [way([(0.1, -0.1), (0.1, 1.1)], natural="coastline"), way(SQUARE, natural="coastline")]
        (sea,) = build_water(elements, BOX)["areas"]
        self.assertEqual(len(sea), 2)

    def test_lake_relation_with_split_outline_and_island(self):
        big = [(0.1, 0.1), (0.9, 0.1), (0.9, 0.9), (0.1, 0.9), (0.1, 0.1)]
        lake = {
            "type": "relation",
            "tags": {"natural": "water"},
            "members": [
                {"role": "outer", "geometry": geom(*big[:3])},
                {"role": "outer", "geometry": geom(*big[2:])},
                {"role": "inner", "geometry": geom(*SQUARE)},
            ],
        }
        (area,) = build_water([lake], BOX)["areas"]
        self.assertEqual(len(area), 2)

    def test_tiny_ponds_dropped_and_thin_rivers_kept_outside_water(self):
        pond = [(0.7, 0.7), (0.7005, 0.7), (0.7005, 0.7005), (0.7, 0.7)]
        result = build_water(
            [way(pond, natural="water"), way(SQUARE, natural="water"), way([(0.0, 0.3), (1.0, 0.3)], waterway="river")], BOX
        )
        self.assertEqual(len(result["areas"]), 1)
        self.assertEqual(len(result["rivers"]), 2)

    def test_centre_is_the_biggest_city_not_a_bigger_town(self):
        def node(lat, place, population=None):  # 1 degree is 111 km
            tags = {"place": place} | ({"population": population} if population else {})
            return {"type": "node", "lat": lat, "lon": 1.0, "tags": tags}

        places = [node(1, "town", "900 000"), node(2, "city", "107384"), node(3, "city", "2952301"), node(4, "city")]
        self.assertEqual(pick_centre(places, 1, 1), [3, 1.0])
        self.assertIsNone(pick_centre([], 1, 1))
        # No city: the nearest, not the biggest, and a town over a slightly closer village.
        towns = [node(5.1, "town", "9000"), node(5.02, "town", "3000"), node(5.0, "village")]
        self.assertEqual(pick_centre(towns, 5, 1), [5.02, 1.0])
        self.assertEqual(pick_centre([node(5.1, "town"), node(5.0, "village")], 5, 1), [5.0, 1.0])

    def test_no_water(self):
        self.assertEqual(build_water([], BOX), {"areas": [], "rivers": []})
