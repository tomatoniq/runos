import unittest
from datetime import datetime

from app.wrapped.best_race import best_race, condense, vdot
from app.wrapped.service import Run
from app.wrapped.share import public_payload


def race(day: str, km: float, seconds: int, name="Race"):
    return Run(
        id=f"{day}-{km}", local=datetime.fromisoformat(f"{day}T09:00:00"), name=name, type="Run", km=km,
        moving_s=seconds, elapsed_s=seconds, elevation_m=0.0, hr_avg=170.0, hr_max=185.0, calories=None,
        is_race=True, achievements=0,
    )


class VdotTests(unittest.TestCase):
    def test_matches_the_published_tables(self):
        self.assertAlmostEqual(vdot(5000, 19 * 60 + 57), 50, delta=0.1)
        self.assertAlmostEqual(vdot(10000, 41 * 60 + 21), 50, delta=0.1)
        self.assertAlmostEqual(vdot(42195, 3 * 3600 + 10 * 60 + 49), 50, delta=0.1)

    def test_the_best_is_the_highest_scoring_personal_best(self):
        runs = [
            race("2025-05-01", 5.0, 1330),
            race("2026-03-22", 10.1, 2478),
            race("2026-04-18", 5.0, 1143),
            race("2026-06-01", 5.0, 1200),  # not a best any more
            race("2026-08-01", 100.0, 40000),  # an ultra
        ]
        run, score = best_race(2026, runs)
        self.assertEqual(run.race_time_s, 1143)
        self.assertAlmostEqual(score, 52.7, delta=0.1)
        self.assertEqual(best_race(2025, runs)[0].race_time_s, 1330)
        self.assertIsNone(best_race(2024, runs))


class CondenseTests(unittest.TestCase):
    def test_stretched_to_the_official_distance_and_time(self):
        n = 1201  # 5.05 km in 20 minutes, a steady pace north
        streams = {
            "time": list(range(n)),
            "distance": [i * 5050 / (n - 1) for i in range(n)],
            "latlng": [[50 + i * 1e-5, 30.0] for i in range(n)],
            "heartrate": [150] * n,
        }
        data = condense(streams, 5000, 1190)
        self.assertEqual(data["points"][0][2:4], [0, 0.0])
        self.assertEqual(data["points"][-1][2:4], [5000, 1190.0])
        self.assertEqual([s["s"] for s in data["splits"]], [238.0] * 5)
        self.assertEqual(data["splits"][0]["hr"], 150)

    def test_a_last_part_kilometre_and_no_route(self):
        n = 600
        streams = {"time": list(range(n)), "distance": [i * 4.0 for i in range(n)], "latlng": [[50.0, 30 + i * 1e-5] for i in range(n)]}
        data = condense(streams, 2300, 600)
        self.assertEqual([s["to_m"] for s in data["splits"]], [1000, 2000, 2300])
        self.assertIsNone(data["points"][5][4])
        self.assertEqual(condense({"time": [0, 1], "distance": [0, 1]}, 5000, 1200), {})


class ShareTests(unittest.TestCase):
    def test_replays_follow_what_is_left_out(self):
        payload = {"places": [], "best_race": {"id": "x", "points": [[1.0, 2.0, 0, 0.0, 170]], "splits": [{"to_m": 1000, "s": 230, "hr": 170}]}}
        shown = public_payload(payload, ["heart_rate"])["best_race"]
        self.assertEqual(shown["points"], [[1.0, 2.0, 0, 0.0, None]])
        self.assertIsNone(shown["splits"][0]["hr"])
        self.assertIsNone(public_payload(payload, ["replays"])["best_race"])
        self.assertIsNone(public_payload(payload, ["races"])["best_race"])
        self.assertEqual(public_payload(payload, [])["best_race"]["points"][0][4], 170)
        self.assertEqual(payload["best_race"]["points"][0][4], 170)
