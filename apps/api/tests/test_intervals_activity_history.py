import os
import unittest
from datetime import date, datetime, timezone
from unittest.mock import patch

from cryptography.fernet import Fernet
from sqlalchemy import create_engine
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.db.base import Base
from app.db.models import Activity, Athlete, IntervalsActivityImport, IntervalsConnection
from app.intervals.activity_history import import_intervals_activity_history
from app.intervals.client import IntervalsAPIError
from app.intervals.security import encrypt_api_key


class IntervalsActivityHistoryImportTests(unittest.TestCase):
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
        self.environment = patch.dict(
            os.environ,
            {"INTERVALS_ENCRYPTION_KEY": Fernet.generate_key().decode("ascii")},
        )
        self.environment.start()
        self.db.add(
            IntervalsConnection(
                athlete_id=self.athlete.id,
                intervals_athlete_id="i-test",
                encrypted_api_key=encrypt_api_key("private-api-key-test"),
                status="active",
                created_at=self.now,
                updated_at=self.now,
            )
        )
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

    def _activity(self, external_id, start_date, name=None, elapsed=3600, moving=3500):
        return {
            "id": external_id,
            "external_id": f"provider-{external_id}",
            "name": name or external_id,
            "type": "Run",
            "start_date": f"{start_date}T08:00:00Z",
            "elapsed_time": elapsed,
            "moving_time": moving,
            "source": "GARMIN_CONNECT",
        }

    def _existing_activity(self, athlete, external_id, name):
        row = Activity(
            athlete_id=athlete.id,
            source="intervals_icu",
            external_id=external_id,
            started_at=datetime(2024, 1, 5, 8, tzinfo=timezone.utc),
            name=name,
            source_data={"name": name},
            created_at=self.now,
            updated_at=self.now,
        )
        self.db.add(row)
        self.db.commit()
        return row

    def test_import_state_is_unique_per_athlete_and_source(self):
        def make_state(source):
            return IntervalsActivityImport(
                athlete_id=self.athlete.id,
                source=source,
                start_date=date(2024, 1, 1),
                end_date=date(2024, 1, 31),
                next_window_start=date(2024, 1, 1),
                status="in_progress",
                completed_windows=0,
                activities_fetched=0,
                activities_inserted=0,
                activities_updated=0,
                failures=0,
                created_at=self.now,
                updated_at=self.now,
            )

        self.db.add(make_state("intervals_icu"))
        self.db.commit()
        self.db.add(make_state("another_source"))
        self.db.commit()

        self.db.add(make_state("intervals_icu"))
        with self.assertRaises(IntegrityError):
            self.db.commit()
        self.db.rollback()

        self.assertEqual(
            self.db.query(IntervalsActivityImport)
            .filter_by(athlete_id=self.athlete.id)
            .count(),
            2,
        )

    @patch("app.intervals.activity_sync.IntervalsClient")
    def test_monthly_windows_aggregate_counts_and_advance_inclusive_dates(self, client_class):
        self.db.add(
            IntervalsActivityImport(
                athlete_id=self.athlete.id,
                source="another_source",
                start_date=date(2020, 1, 1),
                end_date=date(2020, 1, 31),
                next_window_start=date(2020, 1, 1),
                status="in_progress",
                completed_windows=0,
                activities_fetched=0,
                activities_inserted=0,
                activities_updated=0,
                failures=0,
                created_at=self.now,
                updated_at=self.now,
            )
        )
        self.db.commit()
        self._existing_activity(self.athlete, "i-existing", "Before import")
        other_row = self._existing_activity(self.other_athlete, "i-existing", "Other athlete")
        responses = {
            ("2024-01-01", "2024-01-31"): [
                self._activity("i-existing", "2024-01-05", "Updated January"),
                self._activity("i-jan-new", "2024-01-20"),
            ],
            ("2024-02-01", "2024-02-29"): [
                self._activity("i-feb", "2024-02-03"),
            ],
            ("2024-03-01", "2024-03-01"): [],
        }
        calls = []

        def get_activities(athlete_id, oldest=None, newest=None):
            calls.append((athlete_id, oldest, newest))
            return responses[(oldest, newest)]

        client_class.return_value.get_activities.side_effect = get_activities
        with (
            patch("app.intervals.activity_history.HISTORY_IMPORT_START_DATE", date(2024, 1, 1)),
            patch("app.intervals.activity_history.HISTORY_IMPORT_END_DATE", date(2024, 3, 1)),
        ):
            progress = import_intervals_activity_history(self.db, self.athlete)

        self.assertEqual(
            calls,
            [
                ("i-test", "2024-01-01", "2024-01-31"),
                ("i-test", "2024-02-01", "2024-02-29"),
                ("i-test", "2024-03-01", "2024-03-01"),
            ],
        )
        self.assertEqual(progress["start_date"], "2024-01-01")
        self.assertEqual(progress["end_date"], "2024-03-01")
        self.assertEqual(progress["current_window"], None)
        self.assertEqual(progress["completed_windows"], 3)
        self.assertEqual(progress["activities_fetched"], 3)
        self.assertEqual(progress["activities_inserted"], 2)
        self.assertEqual(progress["activities_updated"], 1)
        self.assertEqual(progress["failures"], 0)
        self.assertEqual(progress["status"], "completed")
        self.assertEqual(
            self.db.query(Activity).filter_by(athlete_id=self.athlete.id).count(), 3
        )
        updated_row = (
            self.db.query(Activity)
            .filter_by(athlete_id=self.athlete.id, external_id="i-existing")
            .one()
        )
        self.assertEqual(updated_row.name, "Updated January")
        self.assertEqual(
            self.db.query(Activity).filter_by(id=other_row.id).one().name,
            "Other athlete",
        )
        state = self.db.query(IntervalsActivityImport).filter_by(athlete_id=self.athlete.id, source="intervals_icu").one()
        self.assertEqual(state.source, "intervals_icu")
        self.assertEqual(state.next_window_start, date(2024, 3, 2))

    @patch("app.intervals.activity_sync.IntervalsClient")
    def test_failed_window_keeps_prior_commit_and_retry_resumes_without_duplicates(self, client_class):
        calls = []

        def get_activities(athlete_id, oldest=None, newest=None):
            calls.append((oldest, newest))
            if oldest == "2024-01-01":
                return [self._activity("i-jan", "2024-01-03")]
            if oldest == "2024-02-01" and calls.count((oldest, newest)) == 1:
                raise IntervalsAPIError(503)
            if oldest == "2024-02-01":
                return [self._activity("i-feb", "2024-02-10")]
            return []

        client_class.return_value.get_activities.side_effect = get_activities
        with (
            patch("app.intervals.activity_history.HISTORY_IMPORT_START_DATE", date(2024, 1, 1)),
            patch("app.intervals.activity_history.HISTORY_IMPORT_END_DATE", date(2024, 3, 1)),
        ):
            failed = import_intervals_activity_history(self.db, self.athlete)

            # January's transaction committed even though February failed.
            january = (
                self.db.query(Activity)
                .filter_by(athlete_id=self.athlete.id, external_id="i-jan")
                .one()
            )
            january_id = january.id
            self.assertEqual(failed["status"], "failed")
            self.assertEqual(failed["current_window"], {"oldest": "2024-02-01", "newest": "2024-02-29"})
            self.assertEqual(failed["completed_windows"], 1)
            self.assertEqual(failed["activities_inserted"], 1)
            self.assertEqual(failed["failures"], 1)
            self.assertEqual(failed["last_error"], "Intervals.icu request failed with HTTP 503.")

            completed = import_intervals_activity_history(self.db, self.athlete)

        self.assertEqual(calls[0:2], [("2024-01-01", "2024-01-31"), ("2024-02-01", "2024-02-29")])
        self.assertEqual(calls[2:], [("2024-02-01", "2024-02-29"), ("2024-03-01", "2024-03-01")])
        self.assertEqual(completed["status"], "completed")
        self.assertEqual(completed["completed_windows"], 3)
        self.assertEqual(completed["activities_fetched"], 2)
        self.assertEqual(completed["activities_inserted"], 2)
        self.assertEqual(completed["activities_updated"], 0)
        self.assertEqual(completed["failures"], 1)
        self.assertEqual(
            self.db.query(Activity).filter_by(athlete_id=self.athlete.id).count(), 2
        )
        self.assertEqual(
            self.db.query(Activity)
            .filter_by(athlete_id=self.athlete.id, external_id="i-jan")
            .one()
            .id,
            january_id,
        )

    @patch("app.intervals.activity_sync.IntervalsClient")
    def test_errors_are_sanitized_in_persisted_progress(self, client_class):
        client_class.return_value.get_activities.side_effect = RuntimeError(
            "Authorization: private-api-key-test"
        )
        with (
            patch("app.intervals.activity_history.HISTORY_IMPORT_START_DATE", date(2024, 1, 1)),
            patch("app.intervals.activity_history.HISTORY_IMPORT_END_DATE", date(2024, 1, 1)),
        ):
            progress = import_intervals_activity_history(self.db, self.athlete)

        self.assertEqual(progress["status"], "failed")
        self.assertNotIn("private-api-key-test", repr(progress))
        state = self.db.query(IntervalsActivityImport).filter_by(athlete_id=self.athlete.id, source="intervals_icu").one()
        self.assertNotIn("private-api-key-test", state.last_error)
