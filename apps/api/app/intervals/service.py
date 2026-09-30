from datetime import datetime, timezone
from typing import Any

from sqlalchemy.orm import Session

from app.db.models import Athlete, IntervalsConnection
from app.intervals.client import IntervalsClient
from app.intervals.security import encrypt_api_key


def connect_intervals(
    db: Session,
    athlete: Athlete,
    intervals_athlete_id: str,
    api_key: str,
) -> tuple[IntervalsConnection, dict[str, Any]]:
    """Validate Intervals credentials, then create or replace the connection."""
    intervals_athlete = IntervalsClient(api_key).get_athlete(intervals_athlete_id)
    if not isinstance(intervals_athlete, dict):
        raise ValueError("Intervals.icu returned an invalid athlete response.")
    encrypted_api_key = encrypt_api_key(api_key)
    now = datetime.now(timezone.utc)

    connection = (
        db.query(IntervalsConnection)
        .filter(IntervalsConnection.athlete_id == athlete.id)
        .first()
    )
    if connection is None:
        connection = IntervalsConnection(
            athlete_id=athlete.id,
            intervals_athlete_id=intervals_athlete_id,
            encrypted_api_key=encrypted_api_key,
            status="active",
            last_error=None,
            created_at=now,
            updated_at=now,
        )
        db.add(connection)
    else:
        connection.intervals_athlete_id = intervals_athlete_id
        connection.encrypted_api_key = encrypted_api_key
        connection.status = "active"
        connection.last_error = None
        connection.updated_at = now

    db.commit()
    return connection, intervals_athlete


def get_intervals_connection(
    db: Session,
    athlete: Athlete,
) -> IntervalsConnection | None:
    return (
        db.query(IntervalsConnection)
        .filter(IntervalsConnection.athlete_id == athlete.id)
        .first()
    )


def disconnect_intervals(db: Session, athlete: Athlete) -> None:
    connection = get_intervals_connection(db, athlete)
    if connection is not None:
        db.delete(connection)
        db.commit()
