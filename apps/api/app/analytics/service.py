"""Calculate registered metrics for a single activity."""

from collections.abc import Iterable

from sqlalchemy.orm import Session

from app.analytics.aggregation import (
    aggregate_mean,
    aggregate_sum,
    aggregate_weighted_mean,
)
from app.analytics.registry import ACTIVITY_METRIC_IMPLEMENTATIONS
from app.db.models import Activity, MetricDefinition


class UnknownMetricError(ValueError):
    """Raised when the requested metric key is not in the database registry."""


class InactiveMetricError(ValueError):
    """Raised when a known metric is disabled in the database registry."""


class MetricScopeError(ValueError):
    """Raised when a metric cannot be calculated for an activity."""


class MetricImplementationUnavailableError(ValueError):
    """Raised when a database metric has no code-backed implementation."""


class UnsupportedAggregationError(ValueError):
    """Raised when a metric declares an unsupported aggregation strategy."""


def _resolve_activity_metric(db: Session, metric_key: str):
    definition = (
        db.query(MetricDefinition)
        .filter(MetricDefinition.key == metric_key)
        .one_or_none()
    )
    if definition is None:
        raise UnknownMetricError(f"Unknown metric: {metric_key}")
    if not definition.active:
        raise InactiveMetricError(f"Metric is inactive: {metric_key}")
    if definition.scope != "activity":
        raise MetricScopeError(
            f"Metric scope is not supported for an activity: {metric_key}"
        )

    implementation = ACTIVITY_METRIC_IMPLEMENTATIONS.get(definition.key)
    if implementation is None:
        raise MetricImplementationUnavailableError(
            f"No implementation is available for metric: {metric_key}"
        )
    return definition, implementation


def calculate_activity_metric(db: Session, activity: Activity, metric_key: str):
    """Calculate a registered metric for one activity without persisting a result."""
    _, implementation = _resolve_activity_metric(db, metric_key)
    return implementation(activity)


def aggregate_activity_metric(
    db: Session,
    activities: Iterable[Activity],
    metric_key: str,
):
    """Calculate a metric per activity and combine values using its metadata."""
    definition, implementation = _resolve_activity_metric(db, metric_key)
    if definition.aggregation == "sum":
        return aggregate_sum(implementation(activity) for activity in activities)
    if definition.aggregation == "mean":
        return aggregate_mean(implementation(activity) for activity in activities)
    if definition.aggregation == "weighted_mean":
        return aggregate_weighted_mean(
            (implementation(activity), activity.elapsed_time_seconds)
            for activity in activities
        )
    raise UnsupportedAggregationError(
        f"Unsupported aggregation for metric {metric_key}: {definition.aggregation}"
    )
