import unittest
from datetime import datetime

from app.wrapped.locations import route_centre
from app.wrapped.service import Run, build_journey, build_places, geo_summary, haversine_km, infer_missing_locations, place_from_name


def run_at(day, name, lat, lng, km=10.0, race=False, type_="Run"):
    return Run(
        id=f"{day}-{name}",
        local=datetime.fromisoformat(f"{day}T08:00:00"),
        name=name,
        type=type_,
        km=km,
        moving_s=3000,
        elapsed_s=3000,
        elevation_m=0.0,
        hr_avg=None,
        hr_max=None,
        calories=None,
        is_race=race,
        achievements=0,
        lat=lat,
        lng=lng,
    )


class PlaceNameTests(unittest.TestCase):
    def test_names(self):
        self.assertEqual(place_from_name("Kyiv Running"), "Kyiv")
        self.assertEqual(place_from_name("Salzburg - 4 x 8 minutes"), "Salzburg")
        self.assertEqual(place_from_name("Melbourne - Melbourne Marathon"), "Melbourne")
        self.assertEqual(place_from_name("Kosciuszko National Park Trail Running"), "Kosciuszko National Park")
        self.assertIsNone(place_from_name("Kyiv Half Marathon 2026"))
        self.assertIsNone(place_from_name("Morning Run"))


class PlaceClusterTests(unittest.TestCase):
    def setUp(self):
        self.runs = [
            run_at("2026-01-02", "Melbourne Running", -37.81, 144.96),
            run_at("2026-01-05", "Melbourne Running", -37.85, 145.00),  # ~5 km away: same place
            run_at("2026-03-22", "Kyiv Running", 50.45, 30.52, race=True),
            run_at("2026-03-24", "Kyiv Half Marathon 2026", 50.44, 30.50),
            run_at("2026-04-01", "Treadmill", None, None),
            run_at("2026-05-01", "Melbourne Running", -37.80, 144.97),
        ]

    def test_clusters_in_first_visit_order(self):
        places = build_places(self.runs)
        self.assertEqual([p["label"] for p in places], ["Melbourne", "Kyiv"])
        self.assertEqual([p["runs"] for p in places], [3, 2])
        self.assertEqual(places[1]["races"], 1)
        self.assertEqual(len(places[1]["race_types"]), 1)
        self.assertEqual(places[0]["race_types"], [])
        self.assertEqual(places[0]["first_date"], "2026-01-02")
        self.assertEqual(places[0]["last_date"], "2026-05-01")

    def test_duplicate_label_kept_only_on_biggest_place(self):
        runs = self.runs + [run_at("2026-02-05", "Kyiv Running", -12.05, -77.04)]
        labels = [(p["label"], p["runs"]) for p in build_places(runs)]
        self.assertEqual(labels, [("Melbourne", 3), (None, 1), ("Kyiv", 2)])

    def test_chosen_place_name_wins_over_title(self):
        runs = [run_at("2026-06-25", "Paliki - 3 x 12 minutes", 38.20, 20.44)]
        self.assertEqual(build_places(runs)[0]["label"], "Paliki")
        named = build_places(runs, [(38.20, 20.43, "Lixouri")])
        self.assertEqual(named[0]["label"], "Lixouri")

    def test_chosen_place_name_only_applies_nearby(self):
        places = build_places(self.runs, [(38.20, 20.43, "Lixouri")])
        self.assertEqual([p["label"] for p in places], ["Melbourne", "Kyiv"])

    def test_geo_summary(self):
        geo = geo_summary(build_places(self.runs))
        self.assertEqual(geo["home"]["label"], "Melbourne")
        self.assertEqual(geo["furthest"]["label"], "Kyiv")
        self.assertAlmostEqual(geo["furthest_km"], 14_780, delta=100)

    def test_empty(self):
        self.assertEqual(build_places([run_at("2026-01-01", "Treadmill", None, None)]), [])
        self.assertIsNone(geo_summary([]))

    def test_haversine(self):
        self.assertAlmostEqual(haversine_km((0, 0), (0, 1)), 111.2, delta=0.5)


class JourneyTests(unittest.TestCase):
    def test_legs_follow_travel_and_mark_returns(self):
        runs = [
            run_at("2026-01-02", "Melbourne Running", -37.81, 144.96),
            run_at("2026-01-03", "Melbourne Running", -37.82, 144.97),
            run_at("2026-02-01", "Kyiv Running", 50.44, 30.55, race=True),
            run_at("2026-03-01", "Melbourne Running", -37.80, 144.95),
            run_at("2026-03-02", "Treadmill", None, None),
        ]
        legs = build_journey(runs)
        places = build_places(runs)
        self.assertEqual([(places[l["place"]]["label"], l["first_visit"], l["runs"]) for l in legs],
                         [("Melbourne", True, 2), ("Kyiv", True, 1), ("Melbourne", False, 1)])
        self.assertEqual((legs[0]["start"], legs[0]["end"]), ("2026-01-02", "2026-01-03"))
        self.assertEqual(legs[1]["races"], 1)
        self.assertEqual(len(legs[1]["race_types"]), 1)

    def test_empty(self):
        self.assertEqual(build_journey([run_at("2026-01-01", "Treadmill", None, None)]), [])


class InferLocationTests(unittest.TestCase):
    def test_indoor_between_two_runs_in_same_city_gets_midpoint(self):
        runs = [
            run_at("2026-01-01", "Melbourne Running", -37.80, 144.96),
            run_at("2026-01-02", "Treadmill", None, None, type_="VirtualRun"),
            run_at("2026-01-03", "Melbourne Running", -37.82, 144.98),
        ]
        inferred = infer_missing_locations(runs)[1]
        self.assertTrue(inferred.location_inferred)
        self.assertEqual((inferred.lat, inferred.lng), (-37.81, 144.97))

    def test_between_two_cities_stays_unknown(self):
        runs = [
            run_at("2026-01-01", "Melbourne Running", -37.80, 144.96),
            run_at("2026-01-02", "Treadmill", None, None, type_="VirtualRun"),
            run_at("2026-01-03", "Kyiv Running", 50.44, 30.55),
        ]
        self.assertIsNone(infer_missing_locations(runs)[1].lat)

    def test_no_neighbour_on_one_side_stays_unknown(self):
        runs = [
            run_at("2026-01-02", "Treadmill", None, None, type_="VirtualRun"),
            run_at("2026-01-03", "Kyiv Running", 50.44, 30.55),
        ]
        self.assertIsNone(infer_missing_locations(runs)[0].lat)

    def test_consecutive_indoor_runs_use_outer_neighbours(self):
        runs = [
            run_at("2026-01-01", "Kyiv Running", 50.44, 30.55),
            run_at("2026-01-02", "Treadmill", None, None, type_="VirtualRun"),
            run_at("2026-01-03", "Treadmill", None, None, type_="VirtualRun"),
            run_at("2026-01-04", "Kyiv Running", 50.46, 30.53),
        ]
        result = infer_missing_locations(runs)
        self.assertTrue(all(r.location_inferred for r in result[1:3]))
        self.assertFalse(result[0].location_inferred)

    def test_inferred_runs_count_towards_places(self):
        runs = [
            run_at("2026-01-01", "Kyiv Running", 50.44, 30.55),
            run_at("2026-01-02", "Treadmill", None, None, type_="VirtualRun"),
            run_at("2026-01-03", "Kyiv Running", 50.46, 30.53),
        ]
        (place,) = build_places(infer_missing_locations(runs))
        self.assertEqual((place["runs"], place["indoor"]), (3, 1))


class RouteCentreTests(unittest.TestCase):
    def test_median_point_rounded(self):
        track = [[47.8012, 13.0441], [47.8023, 13.0452], [47.8034, 13.0463]]
        self.assertEqual(route_centre({"latlngs": track}), (47.8, 13.05))

    def test_ignores_glitch_points_from_another_continent(self):
        kyiv = [[50.45, 30.52]] * 90
        lima = [[-12.03, -77.03]] * 10
        self.assertEqual(route_centre({"latlngs": lima + kyiv}), (50.45, 30.52))

    def test_missing_or_bad(self):
        self.assertIsNone(route_centre({"latlngs": []}))
        self.assertIsNone(route_centre({}))
        self.assertIsNone(route_centre({"latlngs": [[None, None]]}))
        self.assertIsNone(route_centre({"latlngs": [[95, 0]]}))
