import unittest
from datetime import datetime, timezone
from unittest.mock import patch
from uuid import UUID

from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.analytics.activity_selection import select_activities
from app.analytics.period_service import calculate_activity_metric_for_period
from app.analytics.service import (
    InactiveMetricError,
    MetricScopeError,
    UnsupportedAggregationError,
    UnknownMetricError,
    aggregate_activity_metric,
)
from app.db.base import Base
from app.db.models import Activity, Athlete, MetricDefinition


METRIC_AGGREGATIONS = {
    "activity.distance": "sum",
    "activity.elapsed_time": "sum",
    "activity.moving_time": "sum",
    "activity.average_speed": "weighted_mean",
    "activity.average_pace": "weighted_mean",
    "activity.elevation_gain": "sum",
    "activity.moving_fraction": "weighted_mean",
}


class ActivityMetricPeriodServiceTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite+pysqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(self.engine)
        self.Session = sessionmaker(bind=self.engine, expire_on_commit=False)
        self.db = self.Session()
        self.now = datetime(2025, 3, 1, tzinfo=timezone.utc)
        self.athlete = self._athlete("Primary")
        self.other_athlete = self._athlete("Other")
        for key, aggregation in METRIC_AGGREGATIONS.items():
            self.db.add(
                MetricDefinition(
                    key=key,
                    name=key,
                    description=key,
                    scope="activity",
                    unit="test",
                    aggregation=aggregation,
                    active=True,
                    created_at=self.now,
                    updated_at=self.now,
                )
            )

        self.outside_before = self._activity(
            1, self.athlete, 7, "Run", "intervals", 999, 100
        )
        self.at_start = self._activity(
            2, self.athlete, 8, "Run", "intervals", 1000, 100
        )
        self.inside_garmin = self._activity(
            3, self.athlete, 9, "Run", "garmin", 3000, 600
        )
        self.inside_ride = self._activity(
            4, self.athlete, 10, "Ride", "intervals", 5000, 500
        )
        self.at_end = self._activity(
            5, self.athlete, 11, "Run", "intervals", 10000, 100
        )
        self.other_athlete_activity = self._activity(
            6, self.other_athlete, 9, "Run", "intervals", 20000, 100
        )
        self.db.add_all(
            [
                self.outside_before,
                self.at_start,
                self.inside_garmin,
                self.inside_ride,
                self.at_end,
                self.other_athlete_activity,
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

    def _activity(self, number, athlete, hour, activity_type, source, distance, elapsed):
        return Activity(
            id=UUID(f"00000000-0000-0000-0000-{number:012d}"),
            athlete_id=athlete.id,
            source=source,
            external_id=f"activity-{number}",
            started_at=datetime(2025, 3, 1, hour, tzinfo=timezone.utc),
            activity_type=activity_type,
            distance_meters=distance,
            elapsed_time_seconds=elapsed,
            moving_time_seconds=elapsed,
            source_data={},
            created_at=self.now,
            updated_at=self.now,
        )

    def _calculate(self, metric_key, start_hour=8, end_hour=11, **filters):
        return calculate_activity_metric_for_period(
            self.db,
            self.athlete.id,
            metric_key,
            datetime(2025, 3, 1, start_hour, tzinfo=timezone.utc),
            datetime(2025, 3, 1, end_hour, tzinfo=timezone.utc),
            **filters,
        )

    def test_basic_period_includes_only_activities_inside_boundaries(self):
        self.assertEqual(self._calculate("activity.distance"), 9000.0)

    def test_start_boundary_is_inclusive(self):
        self.assertEqual(self._calculate("activity.distance", 8, 9), 1000.0)

    def test_end_boundary_is_exclusive(self):
        self.assertEqual(self._calculate("activity.distance", 10, 11), 5000.0)

    def test_athlete_isolation_excludes_other_athletes(self):
        self.assertEqual(self._calculate("activity.distance", 8, 12), 19000.0)

    def test_activity_type_filter_is_passed_through(self):
        self.assertEqual(
            self._calculate("activity.distance", activity_type="Run"), 4000.0
        )

    def test_source_filter_is_passed_through(self):
        self.assertEqual(
            self._calculate("activity.distance", source="garmin"), 3000.0
        )

    def test_combined_filters_are_applied_together(self):
        self.assertEqual(
            self._calculate(
                "activity.distance",
                activity_type="Run",
                source="intervals",
            ),
            1000.0,
        )

    def test_sum_metric_aggregates_multiple_selected_activities(self):
        self.assertEqual(self._calculate("activity.elapsed_time"), 1200.0)

    def test_weighted_metric_uses_full_selection_calculation_aggregation_path(self):
        self.assertAlmostEqual(
            self._calculate("activity.average_speed"), 7.5, places=12
        )

    def test_empty_period_returns_none(self):
        self.assertIsNone(self._calculate("activity.distance", 12, 13))

    def test_lower_layer_metric_errors_propagate(self):
        with self.assertRaises(UnknownMetricError):
            self._calculate("activity.unknown")

        definition = self.db.query(MetricDefinition).filter_by(
            key="activity.distance"
        ).one()
        definition.active = False
        self.db.commit()
        with self.assertRaises(InactiveMetricError):
            self._calculate("activity.distance")

        definition.active = True
        definition.scope = "day"
        self.db.commit()
        with self.assertRaises(MetricScopeError):
            self._calculate("activity.distance")

        definition.scope = "activity"
        definition.aggregation = "median"
        self.db.commit()
        with self.assertRaises(UnsupportedAggregationError):
            self._calculate("activity.distance")

    def test_period_service_composes_selection_and_aggregation(self):
        with (
            patch(
                "app.analytics.period_service.select_activities",
                wraps=select_activities,
            ) as selection,
            patch(
                "app.analytics.period_service.aggregate_activity_metric",
                wraps=aggregate_activity_metric,
            ) as aggregation,
        ):
            result = self._calculate("activity.distance")

        self.assertEqual(result, 9000.0)
        selection.assert_called_once()
        aggregation.assert_called_once()
        selected_activities = aggregation.call_args.args[1]
        self.assertEqual(
            [activity.id for activity in selected_activities],
            [self.at_start.id, self.inside_garmin.id, self.inside_ride.id],
        )

    def test_period_service_performs_only_selects_and_does_not_mutate_records(self):
        activities = [
            self.outside_before,
            self.at_start,
            self.inside_garmin,
            self.inside_ride,
            self.at_end,
            self.other_athlete_activity,
        ]
        activity_values_before = {
            activity.id: (
                activity.started_at,
                activity.activity_type,
                activity.source,
                activity.distance_meters,
                activity.elapsed_time_seconds,
            )
            for activity in activities
        }
        definition = self.db.query(MetricDefinition).filter_by(
            key="activity.distance"
        ).one()
        definition_values_before = (definition.active, definition.scope, definition.aggregation)
        statements = []

        def record_sql(_connection, _cursor, statement, _parameters, _context, _executemany):
            statements.append(statement.lstrip().upper())

        event.listen(self.engine, "before_cursor_execute", record_sql)
        try:
            self._calculate("activity.distance")
        finally:
            event.remove(self.engine, "before_cursor_execute", record_sql)

        self.assertTrue(statements)
        self.assertTrue(all(statement.startswith("SELECT") for statement in statements))
        self.assertEqual(
            {
                activity.id: (
                    activity.started_at,
                    activity.activity_type,
                    activity.source,
                    activity.distance_meters,
                    activity.elapsed_time_seconds,
                )
                for activity in activities
            },
            activity_values_before,
        )
        self.assertEqual(
            (definition.active, definition.scope, definition.aggregation),
            definition_values_before,
        )


if __name__ == "__main__":
    unittest.main()
