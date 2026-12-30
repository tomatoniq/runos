import os
import re
import unittest
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

os.environ.setdefault("DATABASE_URL", "sqlite+pysqlite:///:memory:")

from app.auth.dependencies import get_current_user  # noqa: E402
from app.db.base import Base  # noqa: E402
from app.db.models import Activity, ActivityLocation, Athlete, AthleteMembership, CityWater, RunTerrain, User  # noqa: E402
from app.db.session import get_db  # noqa: E402
from app.wrapped.tracks import encode  # noqa: E402
from main import app  # noqa: E402


class ShareTests(unittest.TestCase):
    def setUp(self):
        engine = create_engine("sqlite+pysqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        Base.metadata.create_all(engine)
        self.db = sessionmaker(bind=engine, expire_on_commit=False)()
        now = datetime.now(timezone.utc)
        stamps = {"created_at": now, "updated_at": now}
        user = User(email="r@example.test", password_hash="x", email_verified=True, is_active=True, **stamps)
        athlete = Athlete(display_name="Runner", timezone="UTC", **stamps)
        self.db.add_all([user, athlete])
        self.db.flush()
        self.db.add(AthleteMembership(user_id=user.id, athlete_id=athlete.id, role="athlete", status="active", **stamps))
        for i in range(12):
            for year in (2025, 2026):
                started = datetime(year, 3, 1, 8, tzinfo=timezone.utc) + timedelta(days=i)
                a = Activity(
                    athlete_id=athlete.id, source="intervals_icu", external_id=f"{year}-{i}", started_at=started,
                    name="Kyiv Running", activity_type="Run", distance_meters=10000 + i, moving_time_seconds=3000,
                    average_heart_rate=151.0, source_data={}, **stamps,
                )
                self.db.add(a)
                self.db.flush()
                self.db.add(ActivityLocation(
                    activity_id=a.id, has_gps=True, lat=50.40 + i / 100, lng=30.55, fetched_at=now,
                    track=encode([(50.44, 30.55), (50.45, 30.56)]),
                ))
        self.db.add(CityWater(lat=50.4, lng=30.6, data={"areas": [], "rivers": []}, fetched_at=now))
        self.db.commit()
        app.dependency_overrides[get_db] = lambda: self.db
        self.user = user
        self.log_in()
        self.client = TestClient(app)

    def log_in(self):
        app.dependency_overrides[get_current_user] = lambda: self.user

    def log_out(self):
        app.dependency_overrides.pop(get_current_user, None)

    def tearDown(self):
        app.dependency_overrides.clear()
        self.db.close()

    def share(self, year=2026, maps=False):
        return self.client.put(f"/wrapped/{year}/share", json={"hidden": ["heart_rate"] + ([] if maps else ["maps", "replays"])}).json()["share"]["token"]

    def test_owner_endpoints_need_login(self):
        self.log_out()
        for call in (self.client.get, self.client.delete):
            self.assertEqual(call("/wrapped/2026/share").status_code, 401)
        self.assertEqual(self.client.put("/wrapped/2026/share", json={}).status_code, 401)
        self.assertEqual(self.client.get("/wrapped/2026").status_code, 401)

    def test_link_works_logged_out_for_that_year_only(self):
        token = self.share()
        self.log_out()
        body = self.client.get(f"/wrapped/shared/{token}")
        self.assertEqual(body.status_code, 200)
        self.assertEqual(body.json()["year"], 2026)
        self.assertEqual({r["date"][:4] for r in body.json()["runs"]}, {"2026"})
        self.assertEqual(self.client.get("/wrapped/shared/wrong").status_code, 404)

    def test_private_values_are_removed(self):
        token = self.share()
        body = self.client.get(f"/wrapped/shared/{token}")
        self.assertNotIn("151", re.sub(r"[0-9a-f-]{36}", "", body.text))  # random ids can contain it
        self.assertEqual(len({(r["lat"], r["lng"]) for r in body.json()["runs"]}), 1)

    def test_maps_only_when_chosen(self):
        token = self.share(maps=False)
        self.assertEqual(self.client.get(f"/wrapped/shared/{token}").json()["top_cities"], [])
        self.assertEqual(self.client.get(f"/wrapped/shared/{token}/routes").json(), {"cities": [], "new_ground": None})
        self.assertEqual(self.share(maps=True), token)  # changing the setting keeps the link
        self.assertEqual(self.client.get(f"/wrapped/shared/{token}").json()["top_cities"], [0])
        self.assertEqual(len(self.client.get(f"/wrapped/shared/{token}/routes").json()["cities"][0]["routes"]), 12)

    def test_races_in_3d_only_and_only_what_is_stored(self):
        runs = self.db.query(Activity).filter(Activity.external_id.in_(["2026-0", "2026-1", "2026-2", "2025-0"])).all()
        race, plain, unbuilt, before = sorted(runs, key=lambda a: ["2026-0", "2026-1", "2026-2", "2025-0"].index(a.external_id))
        for a in (race, unbuilt, before):
            a.source_data = {"race": True}
        point = [50.44, 30.55, 0, 0, 120.0, 151, 0]
        for a in (race, plain, before):
            self.db.add(RunTerrain(activity_id=a.id, data={"kind": "town", "points": [point, point]}, fetched_at=datetime.now(timezone.utc)))
        self.db.commit()
        hide = lambda *parts: self.client.put("/wrapped/2026/share", json={"hidden": list(parts)}).json()["share"]["token"]  # noqa: E731
        token = hide()
        self.log_out()
        scene = lambda a: self.client.get(f"/wrapped/shared/{token}/runs/{a.id}/scene")  # noqa: E731
        self.assertEqual(self.client.get(f"/wrapped/shared/{token}").json()["scenes"], [str(race.id)])
        self.assertEqual(scene(race).json()["points"][0][5], 151)
        # An ordinary run, one with no map yet, and another year's.
        self.assertEqual([scene(a).status_code for a in (plain, unbuilt, before)], [404, 404, 404])
        self.log_in()
        hide("heart_rate")
        self.log_out()
        self.assertEqual(scene(race).json()["points"][0], [50.44, 30.55, 0, 0, 120.0, None, 0])
        for part in ("replays", "races", "places"):
            self.log_in()
            hide(part)
            self.log_out()
            self.assertEqual(scene(race).status_code, 404, part)

    def test_stopping_kills_the_link_and_a_new_one_differs(self):
        token = self.share(maps=True)
        self.client.delete("/wrapped/2026/share")
        self.assertIsNone(self.client.get("/wrapped/2026/share").json()["share"])
        for path in ("", "/routes"):
            self.assertEqual(self.client.get(f"/wrapped/shared/{token}{path}").status_code, 404)
        self.assertNotEqual(self.share(), token)

    def test_no_link_for_a_year_without_runs(self):
        self.assertEqual(self.client.put("/wrapped/2019/share", json={}).status_code, 404)


if __name__ == "__main__":
    unittest.main()
