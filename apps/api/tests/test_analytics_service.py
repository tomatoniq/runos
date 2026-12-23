import unittest
from datetime import datetime, timezone
from unittest.mock import Mock, patch

from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.analytics.registry import ACTIVITY_METRIC_IMPLEMENTATIONS
from app.analytics.service import (
    InactiveMetricError,
    MetricImplementationUnavailableError,
    MetricScopeError,
    UnsupportedAggregationError,
    UnknownMetricError,
    aggregate_activity_metric,
    calculate_activity_metric,
)
from app.db.base import Base
from app.db.models import Activity, Athlete, MetricDefinition


METRIC_METADATA = {
    "activity.distance": ("Distance", "The recorded activity distance.", "meters", "sum"),
    "activity.elapsed_time": ("Elapsed Time", "The recorded activity elapsed time.", "seconds", "sum"),
    "activity.moving_time": ("Moving Time", "The recorded activity moving time.", "seconds", "sum"),
    "activity.average_speed": ("Average Speed", "Activity distance divided by elapsed time.", "meters_per_second", "weighted_mean"),
    "activity.average_pace": ("Average Pace", "Elapsed time divided by activity distance.", "seconds_per_meter", "weighted_mean"),
    "activity.elevation_gain": ("Elevation Gain", "The recorded activity elevation gain.", "meters", "sum"),
    "activity.moving_fraction": ("Moving Fraction", "Moving time divided by elapsed time.", "ratio", "weighted_mean"),
}


class AnalyticsServiceTests(unittest.TestCase):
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
        self.athlete = Athlete(
            display_name="Runner",
            timezone="UTC",
            created_at=self.now,
            updated_at=self.now,
        )
        self.db.add(self.athlete)
        self.db.flush()
        self.activity = Activity(
            athlete_id=self.athlete.id,
            source="intervals_icu",
            external_id="activity-1",
            started_at=self.now,
            distance_meters=12345.678,
            elapsed_time_seconds=3600,
            moving_time_seconds=3300,
            elevation_gain_meters=150.25,
            source_data={},
            created_at=self.now,
            updated_at=self.now,
        )
        self.db.add(self.activity)
        for key, (name, description, unit, aggregation) in METRIC_METADATA.items():
            self.db.add(
                MetricDefinition(
                    key=key,
                    name=name,
                    description=description,
                    scope="activity",
                    unit=unit,
                    aggregation=aggregation,
                    active=True,
                    created_at=self.now,
                    updated_at=self.now,
                )
            )
        self.db.commit()

    def tearDown(self):
        self.db.close()
        Base.metadata.drop_all(self.engine)
        self.engine.dispose()

    def _activity(self, distance, elapsed, moving=None):
        return Activity(
            distance_meters=distance,
            elapsed_time_seconds=elapsed,
            moving_time_seconds=moving,
        )

    def test_activity_distance_returns_stored_value(self):
        self.assertEqual(
            calculate_activity_metric(self.db, self.activity, "activity.distance"),
            12345.678,
        )

    def test_activity_distance_returns_none_when_unavailable(self):
        self.activity.distance_meters = None
        self.assertIsNone(
            calculate_activity_metric(self.db, self.activity, "activity.distance")
        )

    def test_activity_elapsed_time_returns_stored_value_and_none(self):
        self.assertEqual(
            calculate_activity_metric(self.db, self.activity, "activity.elapsed_time"),
            3600,
        )
        self.activity.elapsed_time_seconds = None
        self.assertIsNone(
            calculate_activity_metric(self.db, self.activity, "activity.elapsed_time")
        )

    def test_activity_moving_time_returns_stored_value_and_none(self):
        self.assertEqual(
            calculate_activity_metric(self.db, self.activity, "activity.moving_time"),
            3300,
        )
        self.activity.moving_time_seconds = None
        self.assertIsNone(
            calculate_activity_metric(self.db, self.activity, "activity.moving_time")
        )

    def test_activity_average_speed_and_invalid_inputs(self):
        self.assertAlmostEqual(
            calculate_activity_metric(self.db, self.activity, "activity.average_speed"),
            12345.678 / 3600,
            places=12,
        )
        for distance, elapsed in (
            (None, 3600),
            (12345.678, None),
            (12345.678, 0),
            (12345.678, -1),
        ):
            with self.subTest(distance=distance, elapsed=elapsed):
                self.activity.distance_meters = distance
                self.activity.elapsed_time_seconds = elapsed
                self.assertIsNone(
                    calculate_activity_metric(
                        self.db, self.activity, "activity.average_speed"
                    )
                )

    def test_activity_average_pace_and_invalid_inputs(self):
        self.assertAlmostEqual(
            calculate_activity_metric(self.db, self.activity, "activity.average_pace"),
            3600 / 12345.678,
            places=12,
        )
        for distance, elapsed in (
            (None, 3600),
            (12345.678, None),
            (0, 3600),
            (-1, 3600),
        ):
            with self.subTest(distance=distance, elapsed=elapsed):
                self.activity.distance_meters = distance
                self.activity.elapsed_time_seconds = elapsed
                self.assertIsNone(
                    calculate_activity_metric(
                        self.db, self.activity, "activity.average_pace"
                    )
                )

    def test_activity_elevation_gain_returns_stored_value_and_none(self):
        self.assertEqual(
            calculate_activity_metric(self.db, self.activity, "activity.elevation_gain"),
            150.25,
        )
        self.activity.elevation_gain_meters = None
        self.assertIsNone(
            calculate_activity_metric(self.db, self.activity, "activity.elevation_gain")
        )

    def test_activity_moving_fraction_and_invalid_inputs(self):
        self.assertAlmostEqual(
            calculate_activity_metric(self.db, self.activity, "activity.moving_fraction"),
            3300 / 3600,
            places=12,
        )
        for moving, elapsed in (
            (None, 3600),
            (3300, None),
            (3300, 0),
            (3300, -1),
        ):
            with self.subTest(moving=moving, elapsed=elapsed):
                self.activity.moving_time_seconds = moving
                self.activity.elapsed_time_seconds = elapsed
                self.assertIsNone(
                    calculate_activity_metric(
                        self.db, self.activity, "activity.moving_fraction"
                    )
                )

    def test_all_requested_metrics_are_registered_and_have_active_activity_definitions(self):
        metric_keys = {
            "activity.elapsed_time",
            "activity.moving_time",
            "activity.average_speed",
            "activity.average_pace",
            "activity.elevation_gain",
            "activity.moving_fraction",
        }
        self.assertTrue(metric_keys.issubset(ACTIVITY_METRIC_IMPLEMENTATIONS))

        definitions = {
            definition.key: definition
            for definition in self.db.query(MetricDefinition)
            .filter(MetricDefinition.key.in_(metric_keys))
            .all()
        }
        self.assertEqual(set(definitions), metric_keys)
        for key in metric_keys:
            with self.subTest(key=key):
                self.assertEqual(definitions[key].scope, "activity")
                self.assertTrue(definitions[key].active)
                self.assertEqual(definitions[key].unit, METRIC_METADATA[key][2])
                self.assertEqual(definitions[key].aggregation, METRIC_METADATA[key][3])

    def test_distance_implementation_is_registered_under_stable_key(self):
        self.assertIn("activity.distance", ACTIVITY_METRIC_IMPLEMENTATIONS)

    def test_unknown_metric_key_is_rejected(self):
        with self.assertRaises(UnknownMetricError):
            calculate_activity_metric(self.db, self.activity, "activity.unknown")

    def test_inactive_metric_is_rejected(self):
        definition = self.db.query(MetricDefinition).filter_by(key="activity.distance").one()
        definition.active = False
        self.db.commit()

        with self.assertRaises(InactiveMetricError):
            calculate_activity_metric(self.db, self.activity, "activity.distance")

    def test_metric_without_code_implementation_is_rejected(self):
        self.db.add(
            MetricDefinition(
                key="activity.unavailable",
                name="Unavailable",
                description="No implementation is registered.",
                scope="activity",
                unit="meters",
                aggregation="sum",
                active=True,
                created_at=self.now,
                updated_at=self.now,
            )
        )
        self.db.commit()

        with self.assertRaises(MetricImplementationUnavailableError):
            calculate_activity_metric(self.db, self.activity, "activity.unavailable")

    def test_activity_calculation_rejects_non_activity_scope_before_execution(self):
        definition = self.db.query(MetricDefinition).filter_by(key="activity.distance").one()
        definition.scope = "day"
        self.db.commit()
        implementation = Mock(return_value=12345.678)

        with patch(
            "app.analytics.service.ACTIVITY_METRIC_IMPLEMENTATIONS",
            {"activity.distance": implementation},
        ):
            with self.assertRaises(MetricScopeError):
                calculate_activity_metric(
                    self.db, self.activity, "activity.distance"
                )

        implementation.assert_not_called()

    def test_active_activity_definitions_have_implementations(self):
        active_activity_keys = {
            definition.key
            for definition in self.db.query(MetricDefinition)
            .filter_by(active=True, scope="activity")
            .all()
        }

        self.assertTrue(active_activity_keys)
        self.assertTrue(
            active_activity_keys.issubset(ACTIVITY_METRIC_IMPLEMENTATIONS.keys())
        )
        self.assertIn("activity.distance", active_activity_keys)

    def test_every_python_implementation_has_a_database_definition(self):
        database_keys = {
            key for (key,) in self.db.query(MetricDefinition.key).all()
        }

        self.assertTrue(ACTIVITY_METRIC_IMPLEMENTATIONS)
        self.assertTrue(set(ACTIVITY_METRIC_IMPLEMENTATIONS).issubset(database_keys))
        self.assertIn("activity.distance", database_keys)

    def test_calculation_does_not_mutate_activity(self):
        original_values = {
            key: value
            for key, value in vars(self.activity).items()
            if not key.startswith("_")
        }

        calculate_activity_metric(self.db, self.activity, "activity.distance")

        self.assertEqual(
            {
                key: value
                for key, value in vars(self.activity).items()
                if not key.startswith("_")
            },
            original_values,
        )

    def test_aggregate_distance_sums_values_and_ignores_missing(self):
        activities = [
            self._activity(100.5, 10),
            self._activity(None, 20),
            self._activity(40.25, 30),
        ]
        self.assertEqual(
            aggregate_activity_metric(self.db, activities, "activity.distance"),
            140.75,
        )

    def test_aggregate_elapsed_time_sums_activity_values(self):
        activities = [self._activity(100, 100), self._activity(200, 250)]
        self.assertEqual(
            aggregate_activity_metric(self.db, activities, "activity.elapsed_time"),
            350.0,
        )

    def test_aggregate_average_speed_uses_elapsed_time_weighted_mean(self):
        activities = [
            self._activity(1000, 100),
            self._activity(3000, 600),
            self._activity(None, 900),
        ]
        self.assertAlmostEqual(
            aggregate_activity_metric(self.db, activities, "activity.average_speed"),
            4000 / 700,
            places=12,
        )

    def test_aggregate_average_pace_uses_elapsed_time_weighted_mean(self):
        activities = [
            self._activity(1000, 100),
            self._activity(3000, 600),
            self._activity(None, 900),
        ]
        self.assertAlmostEqual(
            aggregate_activity_metric(self.db, activities, "activity.average_pace"),
            130 / 700,
            places=12,
        )

    def test_aggregate_moving_fraction_uses_elapsed_time_weighted_mean(self):
        activities = [
            self._activity(1000, 100, 80),
            self._activity(3000, 600, 300),
        ]
        self.assertAlmostEqual(
            aggregate_activity_metric(
                self.db, activities, "activity.moving_fraction"
            ),
            380 / 700,
            places=12,
        )

    def test_aggregate_rejects_unknown_inactive_wrong_scope_and_unsupported(self):
        with self.assertRaises(UnknownMetricError):
            aggregate_activity_metric(self.db, [], "activity.unknown")

        definition = self.db.query(MetricDefinition).filter_by(
            key="activity.distance"
        ).one()
        definition.active = False
        self.db.commit()
        with self.assertRaises(InactiveMetricError):
            aggregate_activity_metric(self.db, [], "activity.distance")

        definition.active = True
        definition.scope = "day"
        self.db.commit()
        with self.assertRaises(MetricScopeError):
            aggregate_activity_metric(self.db, [], "activity.distance")

        definition.scope = "activity"
        definition.aggregation = "median"
        self.db.commit()
        with self.assertRaises(UnsupportedAggregationError):
            aggregate_activity_metric(self.db, [], "activity.distance")

    def test_aggregation_does_not_mutate_activity_objects(self):
        activities = [
            self._activity(1000, 100, 80),
            self._activity(3000, 600, 300),
        ]
        before = [
            (activity.distance_meters, activity.elapsed_time_seconds, activity.moving_time_seconds)
            for activity in activities
        ]

        aggregate_activity_metric(self.db, activities, "activity.average_speed")

        after = [
            (activity.distance_meters, activity.elapsed_time_seconds, activity.moving_time_seconds)
            for activity in activities
        ]
        self.assertEqual(after, before)
