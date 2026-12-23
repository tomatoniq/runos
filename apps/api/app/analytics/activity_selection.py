"""Read-only selection of an athlete's activities using explicit filters."""

from datetime import datetime
from uuid import UUID

from sqlalchemy.orm import Session

from app.db.models import Activity


def select_activities(
    db: Session,
    athlete_id: UUID,
    start_at: datetime | None = None,
    end_at: datetime | None = None,
    activity_type: str | None = None,
    source: str | None = None,
) -> list[Activity]:
    """Return matching activities ordered by start time and then ID.

    Time bounds form a half-open interval: ``start_at <= started_at < end_at``.
    The function only issues a SELECT and leaves transaction management to its
    caller.
    """
    query = db.query(Activity).filter(Activity.athlete_id == athlete_id)
    if start_at is not None:
        query = query.filter(Activity.started_at >= start_at)
    if end_at is not None:
        query = query.filter(Activity.started_at < end_at)
    if activity_type is not None:
        query = query.filter(Activity.activity_type == activity_type)
    if source is not None:
        query = query.filter(Activity.source == source)
    return query.order_by(Activity.started_at.asc(), Activity.id.asc()).all()
