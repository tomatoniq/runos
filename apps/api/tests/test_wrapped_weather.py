import unittest
from datetime import date, datetime, timedelta, timezone

from app.wrapped.service import Run
from app.wrapped.weather import condition, date_ranges, summarise, weather_summary

T0 = datetime(2026, 1, 10, tzinfo=timezone.utc)


def hourly(**changes):
    n = 24
    base = {
        "time": [(T0 + timedelta(hours=i)).strftime("%Y-%m-%dT%H:00") for i in range(n)],
        "temperature_2m": [float(i) for i in range(n)],
        "apparent_temperature": [i - 3.0 for i in range(n)],
        "precipitation": [0.0] * n,
        "snowfall": [0.0] * n,
        "snow_depth": [0.0] * n,
        "cloud_cover": [10] * n,
        "is_day": [1 if 7 <= i <= 17 else 0 for i in range(n)],
        "wind_speed_10m": [5.0] * n,
    }
    return base | changes


def spike(hour, amount):
    return [amount if i == hour else 0.0 for i in range(24)]


def weather(**changes):
    return {"temp_c": 12.0, "feels_c": 10.0, "rain_mm": 0.0, "snow_cm": 0.0, "snow_depth_cm": 0.0,
            "cloud_pct": 10.0, "wind_kmh": 5.0, "daylight": True} | changes


def run(i, type_="Run"):
    return Run(id=str(i), local=datetime(2026, 1, 1 + i, 8), name=f"Run {i}", type=type_, km=10, moving_s=3600,
               elapsed_s=3600, elevation_m=0, hr_avg=None, hr_max=None, calories=None, is_race=False,
               achievements=0, lat=50.4, lng=30.5)


class SummariseTests(unittest.TestCase):
    def test_uses_the_hours_of_the_run_not_the_day(self):
        w = summarise(hourly(), T0 + timedelta(hours=9, minutes=30), 3600)
        self.assertAlmostEqual(w["temp_c"], 10.0)
        self.assertAlmostEqual(w["start_temp_c"], 9.5)
        self.assertTrue(w["daylight"])
        self.assertFalse(summarise(hourly(), T0 + timedelta(hours=20), 3600)["daylight"])

    def test_rain_belongs_to_the_hour_before_its_timestamp(self):
        data = hourly(precipitation=spike(10, 4.0))  # fell 09:00-10:00
        self.assertAlmostEqual(summarise(data, T0 + timedelta(hours=9, minutes=30), 3600)["rain_mm"], 2.0)
        self.assertEqual(summarise(data, T0 + timedelta(hours=10), 3600)["rain_mm"], 0.0)

    def test_snow_is_not_counted_as_rain(self):
        w = summarise(hourly(precipitation=spike(10, 1.0), snowfall=spike(10, 0.7)), T0 + timedelta(hours=9), 3600)
        self.assertEqual((w["rain_mm"], w["snow_cm"], condition(w)), (0.0, 0.7, "snow"))

    def test_unavailable_hours_give_nothing(self):
        self.assertIsNone(summarise(hourly(), T0 + timedelta(hours=23), 7200))
        self.assertIsNone(summarise(hourly(temperature_2m=[None] * 24), T0 + timedelta(hours=9), 3600))


class YearTests(unittest.TestCase):
    def test_each_run_has_one_condition(self):
        self.assertEqual(condition(weather()), "sun")
        self.assertEqual(condition(weather(cloud_pct=80)), "cloud")
        self.assertEqual(condition(weather(daylight=False)), "dark")
        self.assertEqual(condition(weather(daylight=False, rain_mm=1)), "rain")

    def test_summary(self):
        runs = [run(0), run(1), run(2), run(3, "VirtualRun"), run(4)]
        data = {"0": weather(temp_c=-7.2, snow_depth_cm=10), "1": weather(temp_c=3.0, rain_mm=2),
                "2": weather(temp_c=5.0), "3": weather(temp_c=40)}
        s = weather_summary(runs, data)
        self.assertEqual(s["measured"], 3)  # treadmill and unknown runs left out
        self.assertEqual([(b["min_c"], b["count"]) for b in s["bands"]], [(-10, 1), (-5, 0), (0, 1), (5, 1)])
        self.assertEqual((s["coldest"]["temp_c"], s["hottest"]["temp_c"], s["wettest"]["name"]), (-7, 5, "Run 1"))
        self.assertEqual((s["below_zero"], s["snow_ground"]), (1, 1))
        self.assertEqual(sum(c["count"] for c in s["conditions"]), 3)
        self.assertAlmostEqual(sum(c["km"] for c in s["conditions"]), s["measured_km"], places=1)
        self.assertAlmostEqual(sum(b["km"] for b in s["bands"]), s["measured_km"], places=1)
        self.assertEqual([b["km"] > 0 for b in s["bands"]], [b["count"] > 0 for b in s["bands"]])
        self.assertIsNone(weather_summary(runs, {}))

    def test_ranges_split_on_long_gaps(self):
        days = [date(2026, 1, 1), date(2026, 1, 20), date(2026, 6, 1)]
        self.assertEqual(date_ranges(days), [(days[0], days[1]), (days[2], days[2])])
