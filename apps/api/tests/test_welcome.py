import os
import unittest
from datetime import date, datetime, timedelta, timezone
from unittest.mock import MagicMock, patch
from urllib.parse import parse_qs, urlparse

from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

os.environ.setdefault("DATABASE_URL", "sqlite+pysqlite:///:memory:")
os.environ.setdefault("INTERVALS_ENCRYPTION_KEY", Fernet.generate_key().decode("ascii"))

from app.auth.dependencies import get_current_user  # noqa: E402
from app.db.base import Base  # noqa: E402
from app.db.models import Activity, Athlete, AthleteMembership, AthleteSettings, IntervalsConnection, PowerThreshold, RunPower, User  # noqa: E402
from app.db.session import get_db  # noqa: E402
from app.intervals.client import IntervalsAPIError, IntervalsClient  # noqa: E402
from app.intervals.security import decrypt_api_key, encrypt_api_key  # noqa: E402
from app.welcome import importing, routes  # noqa: E402
from app.welcome.places import nearest  # noqa: E402
from app.wrapped.intensity import split_speeds, split_watts  # noqa: E402
from main import app  # noqa: E402

YEAR = datetime.now(timezone.utc).year
APP = {"INTERVALS_CLIENT_ID": "7", "INTERVALS_CLIENT_SECRET": "app-secret", "APP_BASE_URL": "https://treximos.test"}


def activity(i, day, km=10.0, pace=300, name="Morning Run", **more):
    seconds = round(km * pace)
    return {"id": f"i{i}", "name": name, "type": "Run", "source": "GARMIN_CONNECT", "start_date": f"{day}T07:00:00Z", "start_date_local": f"{day}T07:00:00",
            "distance": km * 1000, "moving_time": seconds, "elapsed_time": seconds, **more}  # fmt: skip


class WelcomeTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine("sqlite+pysqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        Base.metadata.create_all(self.engine)
        self.Session = sessionmaker(bind=self.engine, expire_on_commit=False)
        self.db = self.Session()
        now = datetime.now(timezone.utc)
        stamps = {"created_at": now, "updated_at": now}
        self.user = User(email="new@example.test", password_hash="x", email_verified=True, is_active=True, **stamps)
        self.athlete = Athlete(display_name="new", timezone="UTC", **stamps)
        self.db.add_all([self.user, self.athlete])
        self.db.flush()
        self.db.add(AthleteMembership(user_id=self.user.id, athlete_id=self.athlete.id, role="athlete", status="active", **stamps))
        self.db.commit()
        app.dependency_overrides = {get_db: lambda: self.db, get_current_user: lambda: self.user}
        self.client = TestClient(app, base_url="https://treximos.test", follow_redirects=False)
        importing._jobs.clear()
        routes._seen.clear()

    def tearDown(self):
        app.dependency_overrides.clear()
        self.db.close()
        self.engine.dispose()

    def connect(self):
        now = datetime.now(timezone.utc)
        self.db.add(IntervalsConnection(athlete_id=self.athlete.id, intervals_athlete_id="i9", encrypted_api_key=encrypt_api_key("token"), kind="oauth", status="active", created_at=now, updated_at=now))
        self.db.commit()

    # ---- pressing Connect

    def test_connecting_needs_the_app_to_be_registered(self):
        with patch.dict(os.environ, {"INTERVALS_CLIENT_ID": "", "INTERVALS_CLIENT_SECRET": ""}):
            self.assertEqual(self.client.get("/intervals/oauth/start").status_code, 503)
            self.assertEqual(self.client.get("/welcome").json()["connect"], {"open": False, "connected": False})

    @patch.dict(os.environ, APP)
    def test_there_and_back_leaves_a_sealed_token(self):
        leaving = self.client.get("/intervals/oauth/start")
        asked = parse_qs(urlparse(leaving.headers["location"]).query)
        self.assertEqual((asked["scope"], asked["redirect_uri"]), (["ACTIVITY:READ"], ["https://treximos.test/api/intervals/oauth/callback"]))
        self.assertNotIn("app-secret", leaving.headers["location"])
        answer = MagicMock(json=lambda: {"access_token": "their-token", "scope": "ACTIVITY:READ", "athlete": {"id": "i9", "name": "New"}})
        with patch("app.intervals.oauth.requests.post", return_value=answer) as post:
            back = self.client.get(f"/intervals/oauth/callback?code=c&state={asked['state'][0]}")
        self.assertEqual(back.headers["location"], "https://treximos.test/welcome?connect=done")
        self.assertEqual(post.call_args.kwargs["data"]["code"], "c")
        made = self.db.query(IntervalsConnection).one()
        self.assertEqual((made.kind, made.intervals_athlete_id, decrypt_api_key(made.encrypted_api_key)), ("oauth", "i9", "their-token"))

    @patch.dict(os.environ, APP)
    def test_nobody_else_can_finish_it(self):
        state = parse_qs(urlparse(self.client.get("/intervals/oauth/start").headers["location"]).query)["state"][0]
        with patch("app.intervals.oauth.requests.post") as post:
            self.assertIn("connect=expired", self.client.get("/intervals/oauth/callback?code=c&state=another").headers["location"])
            self.client.get("/intervals/oauth/start")  # a newer one: the first is no good any more
            self.assertIn("connect=expired", self.client.get(f"/intervals/oauth/callback?code=c&state={state}").headers["location"])
            self.assertIn("connect=declined", self.client.get("/intervals/oauth/callback?error=access_denied").headers["location"])
            self.client.cookies.clear()
            self.assertIn("connect=expired", self.client.get(f"/intervals/oauth/callback?code=c&state={state}").headers["location"])
        post.assert_not_called()
        self.assertEqual(self.db.query(IntervalsConnection).count(), 0)

    @patch("app.intervals.client.time.sleep")
    @patch("app.intervals.client.requests.get")
    def test_a_token_signs_differently_and_being_told_to_wait_waits(self, get, sleep):
        get.side_effect = [MagicMock(ok=False, status_code=429, headers={"Retry-After": "3"}), MagicMock(ok=True, status_code=200, json=lambda: [])]
        self.assertEqual(IntervalsClient("t", kind="oauth").list_activities("id"), [])
        self.assertEqual(get.call_args.kwargs["headers"], {"Authorization": "Bearer t"})
        sleep.assert_called_once_with(3.0)
        get.side_effect = [MagicMock(ok=False, status_code=429, headers={})] * 3
        with self.assertRaises(IntervalsAPIError):
            IntervalsClient("t").list_activities("id")

    # ---- what's there, and bringing it in

    def test_says_what_strava_keeps_back(self):
        self.connect()
        found = [activity(1, f"{YEAR}-03-01"), activity(2, f"{YEAR - 1}-03-01"), activity(3, f"{YEAR}-03-02", type="Ride"),
                 {"id": "i4", "start_date_local": f"{YEAR}-03-03T07:00:00", "source": "STRAVA", "_note": "STRAVA activities are not available via the API"}]  # fmt: skip
        found[2]["type"] = "Ride"
        with patch.object(IntervalsClient, "list_activities", return_value=found):
            seen = self.client.get("/welcome/source").json()
        self.assertEqual((seen["runs"], seen["others"], seen["from_strava"], seen["sources"]), (2, 1, 1, ["Garmin"]))
        self.assertEqual(seen["years"], [{"year": YEAR, "runs": 1}, {"year": YEAR - 1, "runs": 1}])

    def test_brings_in_every_year_and_leaves_out_placeholders(self):
        self.connect()
        there = [activity(1, "2014-05-04"), activity(2, f"{YEAR}-01-05"), {"id": "i3", "start_date_local": f"{YEAR}-01-06T07:00:00", "source": "STRAVA", "_note": "x"}]
        client = MagicMock()
        client.list_activities.return_value = there
        client.get_activities.side_effect = lambda _, oldest, newest: [a for a in there if oldest <= a["start_date_local"][:10] <= newest]
        client.get_streams.return_value = {"time": [0, 1, 2], "velocity_smooth": [3.0, 3.0, 3.0], "watts": [250, 250, 250]}
        client.get_activity_map.return_value = {}
        importing._jobs[self.athlete.id] = {"status": "running"}
        with patch("app.welcome.importing.SessionLocal", self.Session), patch("app.welcome.importing.client_for", return_value=client), \
             patch("app.wrapped.intensity.client_for", return_value=client), patch("app.wrapped.locations.client_for", return_value=client), \
             patch("app.welcome.importing.fetch_missing_weather", return_value={"saved": 0}), patch("app.welcome.importing.fetch_missing_recordings"), patch("app.welcome.importing.name_places"), patch("app.welcome.importing.time.sleep"):  # fmt: skip
            importing._run(self.athlete.id)
        self.assertEqual(importing.job_of(self.athlete.id)["status"], "done", importing.job_of(self.athlete.id))
        self.assertEqual(client.get_activities.call_count, 2)  # only the months with something in them
        self.assertEqual(importing.progress(self.db, self.athlete.id), {"activities": 2, "runs": 2, "routes": 2, "details": 2})
        self.assertEqual(client.get_streams.call_count, 2)  # pace and power in one go
        self.assertEqual(self.db.query(RunPower).count(), 2)

    def test_losing_the_connection_says_so(self):
        self.connect()
        importing._jobs[self.athlete.id] = {"status": "running"}
        client = MagicMock()
        client.list_activities.side_effect = IntervalsAPIError(401)
        with patch("app.welcome.importing.SessionLocal", self.Session), patch("app.welcome.importing.client_for", return_value=client):
            importing._run(self.athlete.id)
        self.assertIn("Connect again", importing.job_of(self.athlete.id)["error"])

    # ---- races, and what training is measured by

    def store(self, *items):
        now = datetime.now(timezone.utc)
        for a in items:
            self.db.add(Activity(athlete_id=self.athlete.id, source="intervals_icu", external_id=a["id"], name=a["name"], activity_type=a["type"], started_at=datetime.fromisoformat(a["start_date"].replace("Z", "+00:00")),
                                 distance_meters=a["distance"], moving_time_seconds=a["moving_time"], elapsed_time_seconds=a["elapsed_time"], average_power_watts=a.get("icu_average_watts"), source_data=a, created_at=now, updated_at=now))  # fmt: skip
        self.db.commit()

    def test_finds_races_that_nobody_marked(self):
        self.connect()
        items = [activity(1, f"{YEAR}-01-10", 21.2, 280, "City Half", race=True), activity(2, f"{YEAR}-01-12", 10.1, 260, "Fast one"), activity(3, f"{YEAR}-01-14", 10.1, 330),
                 activity(4, f"{YEAR}-01-16", 12.0, 300, "River Fun Run"), activity(5, f"{YEAR}-01-18", 8.0, 320)]  # fmt: skip
        self.store(*items)
        shown = self.client.get("/welcome/races").json()
        self.assertEqual([r["name"] for r in shown["marked"]], ["City Half"])
        self.assertEqual({r["name"] for r in shown["maybe"]}, {"Fast one", "River Fun Run"})
        self.assertTrue(shown["maybe"][0]["url"].endswith("/activities/i4"))
        # They mark one there, and press Check again.
        there = [{**i, "race": True} if i["id"] == "i2" else i for i in items]
        with patch.object(IntervalsClient, "list_activities", return_value=there):
            again = self.client.get("/welcome/races?check=true").json()
        self.assertEqual((again["changed"], [r["name"] for r in again["marked"]], [r["name"] for r in again["maybe"]]), (1, ["Fast one", "City Half"], ["River Fun Run"]))

    def test_an_only_5k_isnt_a_race(self):
        self.store(activity(1, f"{YEAR}-01-10", 5.0, 330), activity(2, f"{YEAR}-01-12", 8.0, 330), activity(3, f"{YEAR}-01-14", 6.0, 335))
        self.assertEqual(self.client.get("/welcome/races").json()["maybe"], [])

    def test_places_are_named_after_the_city_round_them(self):
        node = lambda kind, name, lat, **more: {"lat": lat, "lon": 138.6, "tags": {"place": kind, "name": name, **more}}  # noqa: E731
        found = [node("village", "Close by", -34.93), node("city", "Adelaide", -34.80), node("city", "Further", -34.70)]
        self.assertEqual(nearest(found, -34.93, 138.6), "Adelaide")
        self.assertEqual(nearest(found[:1], -34.93, 138.6), "Close by")
        self.assertEqual(nearest([node("city", "Київ", -34.9, **{"name:en": "Kyiv"})], -34.93, 138.6), "Kyiv")
        self.assertIsNone(nearest([node("town", "Too far", -34.5)], -34.93, 138.6))

    def test_power_if_they_have_it_and_pace_if_not(self):
        days = [(date(YEAR, 1, 1) + timedelta(days=i)).isoformat() for i in range(12)]
        self.store(*[activity(i, d, icu_ftp=250, threshold_pace=4.0) for i, d in enumerate(days)])
        got = self.client.get("/welcome/effort").json()
        self.assertEqual((got["by"], got["power"]["enough"], got["pace"]["intervals_s"], got["pace"]["races_s"]), ("pace", False, 250, None))
        self.assertEqual(self.client.put("/welcome/effort", json={"by": "pace", "pace_s": 245}).json()["pace"]["own_s"], 245)
        for a in self.db.query(Activity):
            a.average_power_watts = 260
        self.db.query(AthleteSettings).delete()
        self.db.commit()
        got = self.client.get("/welcome/effort").json()
        self.assertEqual((got["by"], got["power"]["ftp"]), ("power", 250))
        for watts in (301, 305):  # changing your mind doesn't leave two
            self.client.put("/welcome/effort", json={"by": "power", "ftp": watts})
        self.assertEqual([t.watts for t in self.db.query(PowerThreshold)], [305])
        # Ones set with dates are left alone.
        self.db.add(PowerThreshold(athlete_id=self.athlete.id, starts_on=date(YEAR, 1, 5), watts=320))
        self.db.commit()
        self.assertTrue(self.client.put("/welcome/effort", json={"by": "power", "ftp": 280}).json()["power"]["dated"])
        self.assertEqual({t.watts for t in self.db.query(PowerThreshold)}, {305, 320})
        self.assertEqual(self.client.put("/welcome/effort", json={"by": "power", "ftp": 5000}).status_code, 422)

    def test_a_garmin_file_needs_nobody_else(self):
        n = 400
        def run(day, name, pace=300):  # noqa: E306
            speed = 1000 / pace
            r = {"time": [i * 3 for i in range(n)], "distance": [i * 3 * speed for i in range(n)], "lat": [-37.8 + i * 9e-5 for i in range(n)], "lng": [144.9] * n, "altitude": [10.0] * n,
                 "heartrate": [150] * n, "speed": [speed] * n, "watts": [None] * n}  # fmt: skip
            return {"start": f"{YEAR}-02-{day:02}T21:00:00Z", "offset_s": 39600, "kind": "Run", "name": name, "metres": n * 3 * speed, "moving_s": n * 3, "elapsed_s": n * 3, "readings": r}

        sent = {"activities": [run(1, "Easy"), run(3, "Park race", 240), {**run(5, "Weights"), "kind": "WeightTraining", "readings": None}]}
        self.assertEqual(self.client.post("/welcome/garmin", json=sent).json(), {"added": 3})
        self.assertEqual(self.client.post("/welcome/garmin", json=sent).json(), {"added": 0})
        self.assertEqual(self.client.get("/welcome").json()["progress"], {"activities": 3, "runs": 2, "routes": 2, "details": 2})
        shown = self.client.get("/welcome/races").json()
        self.assertEqual([(r["name"], r["date"]) for r in shown["all"]], [("Park race", f"{YEAR}-02-04"), ("Easy", f"{YEAR}-02-02")])  # by the date where they were
        with patch("app.welcome.garmin.finish"):
            self.client.put("/welcome/races", json={"ids": [shown["all"][0]["id"]]})
        self.assertEqual([r["name"] for r in self.client.get("/welcome/races").json()["marked"]], ["Park race"])
        with patch("app.wrapped.best_race.IntervalsClient.get_streams") as asked:
            replay = self.client.get(f"/wrapped/runs/{shown['all'][0]['id']}/recording").json()
        asked.assert_not_called()
        self.assertEqual((replay["points"][-1][3], replay["points"][0][4]), (1200, 150))
        self.client.put("/welcome/effort", json={"by": "pace", "pace_s": 250, "easy_to": 290})
        self.assertEqual(self.client.get("/welcome/effort").json()["easy_to"], 290)
        crooked = run(9, "x")
        crooked["readings"]["lat"].pop()
        self.assertEqual(self.client.post("/welcome/garmin", json={"activities": [crooked]}).status_code, 422)
        self.connect()
        self.assertEqual(self.client.put("/welcome/races", json={"ids": []}).status_code, 409)

    def test_easy_ends_where_they_say(self):
        bins = {str(int(1000 / p / 0.02)): 60 for p in (330, 280, 240)}
        self.assertEqual(split_speeds(bins, 4.0), [60, 60, 60])
        self.assertEqual(split_speeds(bins, 4.0, 1000 / 270), [120, 0, 60])
        self.assertEqual(split_watts({"200": 60, "260": 60, "310": 60}, 300, 265), [120, 0, 60])

    def test_done_is_remembered(self):
        self.assertFalse(self.client.get("/welcome").json()["finished"])
        self.client.post("/welcome/done")
        self.assertTrue(self.client.get("/welcome").json()["finished"])


if __name__ == "__main__":
    unittest.main()
