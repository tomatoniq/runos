"""Orchestration for metric aggregation over an explicit time period."""

from datetime import datetime
from uuid import UUID

from sqlalchemy.orm import Session

from app.analytics.activity_selection import select_activities
from app.analytics.service import aggregate_activity_metric


def calculate_activity_metric_for_period(
    db: Session,
    athlete_id: UUID,
    metric_key: str,
    start_at: datetime,
    end_at: datetime,
    activity_type: str | None = None,
    source: str | None = None,
):
    """Select an athlete's activities for a half-open period and aggregate a metric."""
    activities = select_activities(
        db,
        athlete_id,
        start_at=start_at,
        end_at=end_at,
        activity_type=activity_type,
        source=source,
    )
    return aggregate_activity_metric(db, activities, metric_key)
