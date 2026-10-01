import os
import unittest
from copy import deepcopy
from datetime import date, datetime, timezone
from unittest.mock import patch

from cryptography.fernet import Fernet
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.db.base import Base
from app.db.models import Activity, Athlete, IntervalsConnection
from app.intervals.activity_sync import (
    ACTIVITY_SOURCE,
    IntervalsActivitySyncError,
    map_intervals_activity,
    sync_intervals_activities,
)
from app.intervals.client import IntervalsAPIError
from app.intervals.security import encrypt_api_key


REPRESENTATIVE_ACTIVITY = {
    "id": "i192075977",
    "external_id": "24561607102",
    "icu_athlete_id": "i250587",
    "type": "Run",
    "name": "Melbourne Running",
    "start_date": "2026-10-01T00:58:26Z",
    "start_date_local": "2026-10-01T10:58:26",
    "elapsed_time": 3635,
    "moving_time": 3490,
    "distance": 12010.04,
    "total_elevation_gain": 50.0,
    "calories": 1156,
    "average_heartrate": 159,
    "max_heartrate": 175,
    "icu_average_watts": 275,
    "max_speed": 5.151,
    "average_speed": 3.304,
    "source": "GARMIN_CONNECT",
    "device_name": "Garmin fenix 7 Pro",
}


class IntervalsActivityMappingTests(unittest.TestCase):
    def test_maps_representative_activity_without_mutating_source(self):
        source = deepcopy(REPRESENTATIVE_ACTIVITY)
        mapped = map_intervals_activity(source)

        self.assertEqual(mapped["source"], "intervals_icu")
        self.assertEqual(mapped["external_id"], "i192075977")
        self.assertNotEqual(mapped["external_id"], source["external_id"])
        self.assertEqual(mapped["activity_type"], "Run")
        self.assertEqual(mapped["started_at"], datetime(2026, 10, 1, 0, 58, 26, tzinfo=timezone.utc))
        self.assertEqual(mapped["elapsed_time_seconds"], 3635)
        self.assertIsInstance(mapped["elapsed_time_seconds"], int)
        self.assertEqual(mapped["moving_time_seconds"], 3490)
        self.assertIsInstance(mapped["moving_time_seconds"], int)
        self.assertEqual(mapped["distance_meters"], 12010.04)
        self.assertEqual(mapped["elevation_gain_meters"], 50.0)
        self.assertEqual(mapped["average_heart_rate"], 159)
        self.assertEqual(mapped["maximum_heart_rate"], 175)
        self.assertEqual(mapped["average_power_watts"], 275)
        self.assertIsNone(mapped["maximum_power_watts"])
        self.assertEqual(mapped["source_data"], source)
        self.assertIsNot(mapped["source_data"], source)
        self.assertEqual(mapped["source_data"]["source"], "GARMIN_CONNECT")
        self.assertEqual(mapped["source_data"]["external_id"], "24561607102")
        self.assertEqual(source, REPRESENTATIVE_ACTIVITY)

    def test_missing_and_null_optional_fields_map_to_none(self):
        mapped = map_intervals_activity(
            {"id": "i-empty", "start_date": "2026-10-01T00:00:00+00:00", "distance": None}
        )

        for field in (
            "name",
            "activity_type",
            "elapsed_time_seconds",
            "moving_time_seconds",
            "distance_meters",
            "elevation_gain_meters",
            "calories",
            "average_heart_rate",
            "maximum_heart_rate",
            "average_power_watts",
            "maximum_power_watts",
        ):
            self.assertIsNone(mapped[field], field)

    def test_rejects_timestamp_without_timezone(self):
        with self.assertRaisesRegex(ValueError, "must include a timezone"):
            map_intervals_activity({"id": "i1", "start_date": "2026-10-01T10:00:00"})


class IntervalsActivitySyncTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite+pysqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(self.engine)
        self.Session = sessionmaker(bind=self.engine, expire_on_commit=False)
        self.db = self.Session()
        self.now = datetime.now(timezone.utc)
        self.athlete = self._new_athlete("Primary")
        self.other_athlete = self._new_athlete("Other")
        encryption_key = Fernet.generate_key().decode("ascii")
        self.environment = patch.dict(os.environ, {"INTERVALS_ENCRYPTION_KEY": encryption_key})
        self.environment.start()
        self.connection = IntervalsConnection(
            athlete_id=self.athlete.id,
            intervals_athlete_id="i250587",
            encrypted_api_key=encrypt_api_key("api-secret-test-value"),
            status="active",
            last_successful_sync_at=self.now,
            last_error="previous error",
            created_at=self.now,
            updated_at=self.now,
        )
        self.db.add(self.connection)
        self.db.commit()

    def tearDown(self):
        self.environment.stop()
        self.db.close()
        Base.metadata.drop_all(self.engine)
        self.engine.dispose()

    def _new_athlete(self, name):
        athlete = Athlete(
            display_name=name,
            timezone="UTC",
            created_at=self.now,
            updated_at=self.now,
        )
        self.db.add(athlete)
        self.db.flush()
        return athlete

    @patch("app.intervals.activity_sync.IntervalsClient")
    def test_inserts_then_repeated_sync_updates_without_duplicates(self, client_class):
        client_class.return_value.get_activities.return_value = [deepcopy(REPRESENTATIVE_ACTIVITY)]
        result = sync_intervals_activities(self.db, self.athlete, date(2026, 9, 24), date(2026, 10, 1))

        self.assertEqual(result, {"synced_count": 1, "inserted_count": 1, "updated_count": 0})
        client_class.return_value.get_activities.assert_called_once_with(
            "i250587", oldest="2026-09-24", newest="2026-10-01"
        )
        row = self.db.query(Activity).filter_by(athlete_id=self.athlete.id).one()
        activity_pk = row.id
        self.assertEqual(row.source, ACTIVITY_SOURCE)
        self.assertEqual(row.external_id, "i192075977")
        self.assertEqual(row.elapsed_time_seconds, 3635)
        self.assertEqual(row.moving_time_seconds, 3490)

        changed = deepcopy(REPRESENTATIVE_ACTIVITY)
        changed.update({"name": "Updated Run", "elapsed_time": 3660, "moving_time": 3400})
        client_class.return_value.get_activities.return_value = [changed]
        result = sync_intervals_activities(self.db, self.athlete, "2026-09-24", "2026-10-01")

        self.assertEqual(result, {"synced_count": 1, "inserted_count": 0, "updated_count": 1})
        rows = self.db.query(Activity).filter_by(athlete_id=self.athlete.id).all()
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0].id, activity_pk)
        self.assertEqual(rows[0].name, "Updated Run")
        self.assertEqual(rows[0].elapsed_time_seconds, 3660)
        self.assertEqual(rows[0].moving_time_seconds, 3400)
        self.assertEqual(rows[0].source_data["source"], "GARMIN_CONNECT")

        saved_connection = self.db.query(IntervalsConnection).filter_by(athlete_id=self.athlete.id).one()
        self.assertIsNone(saved_connection.last_error)
        self.assertIsNotNone(saved_connection.last_sync_at)
        self.assertEqual(saved_connection.last_sync_at, saved_connection.last_successful_sync_at)

    @patch("app.intervals.activity_sync.IntervalsClient")
    def test_upsert_is_always_scoped_to_the_supplied_athlete(self, client_class):
        other_row = Activity(
            athlete_id=self.other_athlete.id,
            source=ACTIVITY_SOURCE,
            external_id="i192075977",
            started_at=datetime(2026, 10, 1, tzinfo=timezone.utc),
            name="Other athlete activity",
            source_data={"name": "Other athlete activity"},
            created_at=self.now,
            updated_at=self.now,
        )
        self.db.add(other_row)
        self.db.commit()
        client_class.return_value.get_activities.return_value = [deepcopy(REPRESENTATIVE_ACTIVITY)]

        sync_intervals_activities(self.db, self.athlete, "2026-09-24", "2026-10-01")

        self.assertEqual(
            self.db.query(Activity).filter_by(athlete_id=self.athlete.id).count(), 1
        )
        preserved = self.db.query(Activity).filter_by(athlete_id=self.other_athlete.id).one()
        self.assertEqual(preserved.name, "Other athlete activity")

    @patch("app.intervals.activity_sync.IntervalsClient")
    def test_upstream_failure_updates_error_metadata_without_marking_success(self, client_class):
        client_class.return_value.get_activities.side_effect = IntervalsAPIError(401)

        with self.assertRaises(IntervalsActivitySyncError) as caught:
            sync_intervals_activities(self.db, self.athlete, "2026-09-24", "2026-10-01")

        self.assertNotIn("api-secret-test-value", str(caught.exception))
        connection = self.db.query(IntervalsConnection).filter_by(athlete_id=self.athlete.id).one()
        self.assertIsNotNone(connection.last_sync_at)
        self.assertEqual(connection.last_successful_sync_at, self.now.replace(tzinfo=None))
        self.assertEqual(connection.last_error, "Intervals.icu request failed with HTTP 401.")
        self.assertEqual(self.db.query(Activity).filter_by(athlete_id=self.athlete.id).count(), 0)

    @patch("app.intervals.activity_sync.IntervalsClient")
    def test_invalid_item_fails_batch_without_partial_activity_writes(self, client_class):
        client_class.return_value.get_activities.return_value = [
            deepcopy(REPRESENTATIVE_ACTIVITY),
            {"id": "missing-start"},
        ]

        with self.assertRaises(IntervalsActivitySyncError):
            sync_intervals_activities(self.db, self.athlete, "2026-09-24", "2026-10-01")

        self.assertEqual(self.db.query(Activity).filter_by(athlete_id=self.athlete.id).count(), 0)
        connection = self.db.query(IntervalsConnection).filter_by(athlete_id=self.athlete.id).one()
        self.assertEqual(
            connection.last_error,
            "Intervals.icu returned invalid activity data or credentials.",
        )
        self.assertEqual(connection.last_successful_sync_at, self.now.replace(tzinfo=None))

    @patch("app.intervals.activity_sync.IntervalsClient")
    def test_request_exception_text_and_credentials_are_not_exposed(self, client_class):
        client_class.return_value.get_activities.side_effect = RuntimeError(
            "Authorization: api-secret-test-value"
        )

        with self.assertRaises(IntervalsActivitySyncError) as caught:
            sync_intervals_activities(self.db, self.athlete, "2026-09-24", "2026-10-01")

        self.assertNotIn("api-secret-test-value", str(caught.exception))
        connection = self.db.query(IntervalsConnection).filter_by(athlete_id=self.athlete.id).one()
        self.assertNotIn("api-secret-test-value", connection.last_error)
        self.assertNotIn(connection.encrypted_api_key, connection.last_error)

    def test_requires_active_connection(self):
        self.connection.status = "inactive"
        self.db.commit()

        with self.assertRaisesRegex(IntervalsActivitySyncError, "No active Intervals"):
            sync_intervals_activities(self.db, self.athlete, "2026-09-24", "2026-10-01")
