import unittest

from sqlalchemy import Integer
from sqlalchemy.dialects import postgresql

from app.db.models import Activity


class ActivityModelTests(unittest.TestCase):
    def test_identity_constraint_is_athlete_and_source_scoped(self):
        constraints = Activity.__table__.constraints
        identity_constraint = next(
            constraint
            for constraint in constraints
            if getattr(constraint, "name", None)
            == "uq_activities_athlete_source_external_id"
        )

        self.assertEqual(
            [column.name for column in identity_constraint.columns],
            ["athlete_id", "source", "external_id"],
        )

    def test_source_data_uses_postgresql_jsonb(self):
        source_data = Activity.__table__.c.source_data

        self.assertIsInstance(source_data.type.dialect_impl(postgresql.dialect()), postgresql.JSONB)
        self.assertFalse(source_data.nullable)

    def test_activity_has_athlete_scoped_history_index_and_cascade(self):
        indexes = {
            index.name: [column.name for column in index.columns]
            for index in Activity.__table__.indexes
        }
        athlete_fk = next(iter(Activity.__table__.c.athlete_id.foreign_keys))

        self.assertEqual(
            indexes["ix_activities_athlete_started_at"],
            ["athlete_id", "started_at"],
        )
        self.assertEqual(athlete_fk.target_fullname, "athletes.id")
        self.assertEqual(athlete_fk.ondelete, "CASCADE")
        self.assertIsInstance(Activity.__table__.c.elapsed_time_seconds.type, Integer)
        self.assertIsInstance(Activity.__table__.c.moving_time_seconds.type, Integer)

    def test_activity_does_not_include_reconciliation_columns(self):
        self.assertNotIn("deleted_at", Activity.__table__.c)
        self.assertNotIn("last_seen_at", Activity.__table__.c)
