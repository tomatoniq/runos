import json
import unittest
from datetime import datetime, timedelta

from app.wrapped.service import Run, build_wrapped
from app.wrapped.share import PARTS, hidden_parts, public_payload


def a_year():
    start = datetime(2026, 1, 3, 6, 17)
    runs = [
        Run(
            id=f"r{i}", local=start + timedelta(days=i), name="Kyiv Marathon" if i == 5 else "Kyiv Running", type="Run", km=42.2 if i == 5 else 10.0,
            moving_s=3000 + i, elapsed_s=3000 + i, elevation_m=50.0, hr_avg=151.0, hr_max=183.0, calories=500.0,
            is_race=i == 5, achievements=0, lat=50.4501, lng=30.5234,
        )
        for i in range(14)
    ]
    payload = build_wrapped(2026, runs, [("WeightTraining", 3600)], None, [(50.45, 30.52, "Kyiv")])
    moment = {"date": "2026-01-03T06:17", "name": "Kyiv Running", "place": "Kyiv", "lat": 50.4501, "lng": 30.5234, "temp_c": -9, "km": 10.0}
    payload["weather"] = {"coldest": moment}
    payload["intensity"] = [{"key": "power", "threshold": [330]}, {"key": "hr", "threshold": [170]}]
    payload["best_race"] = {"id": "r5", "vdot": 50.0, "km": 42.195, "points": [[50.4501, 30.5234, 0, 0.0, 151]], "splits": [{"to_m": 1000, "s": 240, "hr": 151}]}
    payload["races"][0]["start_temp_c"], payload["races"][0]["weather"] = -9, "snow"
    return payload


class HiddenPartsTests(unittest.TestCase):
    def shown(self, *hidden):
        payload = a_year()
        before = json.dumps(payload, sort_keys=True)
        result = public_payload(payload, list(hidden))
        self.assertEqual(json.dumps(payload, sort_keys=True), before)  # the owner's stays as it was
        return result, json.dumps(result, ensure_ascii=False)

    def test_everything_shown(self):
        result, text = self.shown()
        self.assertEqual(result["races"][0]["hr_avg"], 151)
        self.assertEqual(result["best_race"]["points"][0][4], 151)
        self.assertEqual(result["hidden"], [])

    def test_heart_rate(self):
        result, text = self.shown("heart_rate")
        self.assertNotIn("151", text)
        self.assertNotIn("183", text)
        self.assertEqual([m["key"] for m in result["intensity"]], ["power"])

    def test_places_take_maps_replays_and_names_with_them(self):
        result, text = self.shown("places")
        for trace in ("Kyiv", "50.4", "30.5"):
            self.assertNotIn(trace, text)
        self.assertEqual((result["places"], result["journey"], result["best_race"], result["top_cities"]), ([], [], None, []))
        self.assertFalse(result["replays"])
        self.assertEqual(hidden_parts(["places"]), ["maps", "replays", "places"])

    def test_races(self):
        result, text = self.shown("races")
        self.assertNotIn("Marathon", text)
        self.assertNotIn('"is_race": true', text)
        self.assertEqual((result["races"], result["totals"]["races"], result["best_race"]), ([], 0, None))

    def test_times(self):
        result, text = self.shown("times")
        self.assertNotIn("06:17", text)
        self.assertEqual(result["highlights"]["hours"], [])

    def test_weather_intensity_and_other_training(self):
        result, text = self.shown("weather", "intensity", "other")
        self.assertNotIn("temp_c\": -9", text)
        self.assertNotIn("snow", text)
        self.assertNotIn("330", text)
        self.assertNotIn("WeightTraining", text)

    def test_all_at_once_and_unknown_names(self):
        self.shown(*PARTS)
        self.assertEqual(hidden_parts(["nonsense"]), [])


if __name__ == "__main__":
    unittest.main()
