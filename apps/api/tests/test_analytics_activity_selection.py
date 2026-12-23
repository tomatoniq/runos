import unittest
from datetime import datetime, timezone
from uuid import UUID

from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.analytics.activity_selection import select_activities
from app.db.base import Base
from app.db.models import Activity, Athlete


class ActivitySelectionTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite+pysqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(self.engine)
        self.Session = sessionmaker(bind=self.engine, expire_on_commit=False)
        self.db = self.Session()
        self.now = datetime(2025, 1, 1, tzinfo=timezone.utc)
        self.athlete = self._athlete("Primary")
        self.other_athlete = self._athlete("Other")

        self.early = self._activity(
            1, self.athlete, datetime(2025, 1, 1, 8, tzinfo=timezone.utc), "Run", "intervals"
        )
        self.same_time_first = self._activity(
            2, self.athlete, datetime(2025, 1, 1, 9, tzinfo=timezone.utc), "Run", "garmin"
        )
        self.same_time_second = self._activity(
            3, self.athlete, datetime(2025, 1, 1, 9, tzinfo=timezone.utc), "Run", "intervals"
        )
        self.at_end = self._activity(
            4, self.athlete, datetime(2025, 1, 2, 8, tzinfo=timezone.utc), "Ride", "intervals"
        )
        self.other_activity = self._activity(
            5, self.other_athlete, datetime(2025, 1, 1, 10, tzinfo=timezone.utc), "Run", "intervals"
        )
        self.db.add_all(
            [
                self.early,
                self.same_time_first,
                self.same_time_second,
                self.at_end,
                self.other_activity,
            ]
        )
        self.db.commit()

    def tearDown(self):
        self.db.close()
        Base.metadata.drop_all(self.engine)
        self.engine.dispose()

    def _athlete(self, name):
        athlete = Athlete(
            display_name=name,
            timezone="UTC",
            created_at=self.now,
            updated_at=self.now,
        )
        self.db.add(athlete)
        self.db.flush()
        return athlete

    def _activity(self, number, athlete, started_at, activity_type, source):
        return Activity(
            id=UUID(f"00000000-0000-0000-0000-{number:012d}"),
            athlete_id=athlete.id,
            source=source,
            external_id=f"activity-{number}",
            started_at=started_at,
            activity_type=activity_type,
            source_data={},
            created_at=self.now,
            updated_at=self.now,
        )

    def _ids(self, activities):
        return [activity.id for activity in activities]

    def test_athlete_filter_excludes_other_athletes(self):
        selected = select_activities(self.db, self.athlete.id)
        self.assertNotIn(self.other_activity.id, self._ids(selected))

    def test_athlete_only_returns_all_activities_in_chronological_order(self):
        selected = select_activities(self.db, self.athlete.id)
        self.assertEqual(
            self._ids(selected),
            [
                self.early.id,
                self.same_time_first.id,
                self.same_time_second.id,
                self.at_end.id,
            ],
        )

    def test_start_at_is_inclusive_and_excludes_earlier_activities(self):
        boundary = datetime(2025, 1, 1, 9, tzinfo=timezone.utc)
        selected = select_activities(self.db, self.athlete.id, start_at=boundary)
        self.assertEqual(
            self._ids(selected),
            [self.same_time_first.id, self.same_time_second.id, self.at_end.id],
        )

    def test_end_at_is_exclusive_and_includes_earlier_activities(self):
        boundary = datetime(2025, 1, 1, 9, tzinfo=timezone.utc)
        selected = select_activities(self.db, self.athlete.id, end_at=boundary)
        self.assertEqual(self._ids(selected), [self.early.id])

    def test_both_boundaries_use_half_open_interval(self):
        start = datetime(2025, 1, 1, 9, tzinfo=timezone.utc)
        end = datetime(2025, 1, 2, 8, tzinfo=timezone.utc)
        selected = select_activities(
            self.db, self.athlete.id, start_at=start, end_at=end
        )
        self.assertEqual(
            self._ids(selected), [self.same_time_first.id, self.same_time_second.id]
        )

    def test_activity_type_filter_is_exact(self):
        selected = select_activities(self.db, self.athlete.id, activity_type="Ride")
        self.assertEqual(self._ids(selected), [self.at_end.id])

    def test_source_filter_is_exact(self):
        selected = select_activities(self.db, self.athlete.id, source="garmin")
        self.assertEqual(self._ids(selected), [self.same_time_first.id])

    def test_combined_filters_are_applied_together(self):
        selected = select_activities(
            self.db,
            self.athlete.id,
            start_at=datetime(2025, 1, 1, 9, tzinfo=timezone.utc),
            end_at=datetime(2025, 1, 2, 8, tzinfo=timezone.utc),
            activity_type="Run",
            source="intervals",
        )
        self.assertEqual(self._ids(selected), [self.same_time_second.id])

    def test_identical_start_times_are_ordered_by_id(self):
        selected = select_activities(
            self.db,
            self.athlete.id,
            start_at=datetime(2025, 1, 1, 9, tzinfo=timezone.utc),
            end_at=datetime(2025, 1, 1, 10, tzinfo=timezone.utc),
        )
        tied = [activity for activity in selected if activity.started_at.hour == 9]
        self.assertEqual(
            self._ids(tied), [self.same_time_first.id, self.same_time_second.id]
        )

    def test_empty_result_is_an_empty_collection(self):
        selected = select_activities(self.db, self.athlete.id, source="missing")
        self.assertEqual(selected, [])

    def test_selection_uses_only_select_and_does_not_mutate_activities(self):
        before = {
            activity.id: (activity.started_at, activity.activity_type, activity.source)
            for activity in (self.early, self.same_time_first, self.same_time_second, self.at_end)
        }
        statements = []

        def record_sql(_connection, _cursor, statement, _parameters, _context, _executemany):
            statements.append(statement.lstrip().upper())

        event.listen(self.engine, "before_cursor_execute", record_sql)
        try:
            selected = select_activities(self.db, self.athlete.id)
        finally:
            event.remove(self.engine, "before_cursor_execute", record_sql)

        after = {
            activity.id: (activity.started_at, activity.activity_type, activity.source)
            for activity in selected
        }
        self.assertEqual(after, before)
        self.assertTrue(statements)
        self.assertTrue(all(statement.startswith("SELECT") for statement in statements))


if __name__ == "__main__":
    unittest.main()
