from datetime import datetime, timezone
from typing import Any

import requests
from sqlalchemy.orm import Session

from app.db.models import Athlete, IntervalsConnection
from app.intervals.client import BASE_URL, IntervalsClient
from app.intervals.security import decrypt_api_key, encrypt_api_key


def client_for(connection: IntervalsConnection) -> IntervalsClient:
    return IntervalsClient(decrypt_api_key(connection.encrypted_api_key), kind=connection.kind)


def connect_intervals(
    db: Session,
    athlete: Athlete,
    intervals_athlete_id: str,
    api_key: str,
    kind: str = "key",
    intervals_athlete: dict[str, Any] | None = None,
) -> tuple[IntervalsConnection, dict[str, Any]]:
    """Validate Intervals credentials, then create or replace the connection. A token comes with whose it is."""
    if kind == "key":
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
            kind=kind,
            status="active",
            last_error=None,
            created_at=now,
            updated_at=now,
        )
        db.add(connection)
    else:
        connection.intervals_athlete_id = intervals_athlete_id
        connection.encrypted_api_key = encrypted_api_key
        connection.kind = kind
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


def revoke(connection: IntervalsConnection) -> None:
    """Hands a token back, so that Intervals knows as well. It's forgotten here whether or not that works."""
    try:
        requests.delete(f"{BASE_URL}/disconnect-app", headers={"Authorization": f"Bearer {decrypt_api_key(connection.encrypted_api_key)}"}, timeout=10)
    except (requests.RequestException, ValueError):
        pass


def disconnect_intervals(db: Session, athlete: Athlete) -> None:
    connection = get_intervals_connection(db, athlete)
    if connection is not None:
        if connection.kind == "oauth":
            revoke(connection)
        db.delete(connection)
        db.commit()
