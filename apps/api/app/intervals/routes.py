from fastapi import APIRouter, Depends, HTTPException, status
from requests import RequestException
from sqlalchemy.orm import Session

from app.auth.dependencies import get_current_user
from app.db.models import Activity, Athlete, AthleteMembership, IntervalsConnection, User
from app.db.session import get_db
from app.intervals.client import IntervalsAPIError
from app.intervals.schemas import (
    IntervalsConnectRequest,
    IntervalsConnectResponse,
    IntervalsConnectionResponse,
    IntervalsDisconnectResponse,
)
from app.intervals.service import (
    connect_intervals,
    disconnect_intervals,
    get_intervals_connection,
)


router = APIRouter(prefix="/intervals", tags=["intervals"])


def _can_connect() -> bool:
    from app.intervals.oauth import configured

    return configured()


def _current_athlete(db: Session, user: User) -> Athlete:
    membership = (
        db.query(AthleteMembership)
        .filter(
            AthleteMembership.user_id == user.id,
            AthleteMembership.status == "active",
        )
        .first()
    )
    if membership is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="No active athlete membership found.",
        )
    return membership.athlete


def _may_use_key(db: Session, athlete: Athlete) -> bool:
    """An API key is for its owner's own use: Intervals' terms don't let an app collect other people's. So only somebody
    whose runs already came in with one can give a new one. Everybody else presses Connect (see oauth.py)."""
    connection = get_intervals_connection(db, athlete)
    if connection is not None:
        return connection.kind == "key"
    return db.query(Activity.id).filter(Activity.athlete_id == athlete.id).first() is not None


def _upstream_error(exc: IntervalsAPIError) -> HTTPException:
    if exc.status_code == 401:
        code = status.HTTP_401_UNAUTHORIZED
        detail = "Intervals.icu rejected the supplied credentials."
    elif 400 <= exc.status_code < 500:
        code = status.HTTP_400_BAD_REQUEST
        detail = "Intervals.icu rejected the connection request."
    else:
        code = status.HTTP_502_BAD_GATEWAY
        detail = "Intervals.icu is unavailable."
    return HTTPException(status_code=code, detail=detail)


@router.post("/connect", response_model=IntervalsConnectResponse)
def connect(
    request: IntervalsConnectRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    athlete = _current_athlete(db, user)
    if not _may_use_key(db, athlete):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Please connect with the Connect button instead of a key.")
    try:
        connection, intervals_athlete = connect_intervals(
            db,
            athlete,
            request.intervals_athlete_id,
            request.api_key,
        )
    except IntervalsAPIError as exc:
        raise _upstream_error(exc) from None
    except RequestException:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Unable to reach Intervals.icu.",
        ) from None
    except ValueError:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Intervals.icu returned an invalid response.",
        ) from None
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Unable to save the Intervals connection.",
        ) from None

    athlete_name = intervals_athlete.get("name")
    if not isinstance(athlete_name, str):
        athlete_name = None
    return IntervalsConnectResponse(
        connected=True,
        intervals_athlete_id=connection.intervals_athlete_id,
        status=connection.status,
        athlete_name=athlete_name,
    )


@router.get("/connection", response_model=IntervalsConnectionResponse)
def connection(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    athlete = _current_athlete(db, user)
    try:
        record = get_intervals_connection(db, athlete)
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Unable to load the Intervals connection.",
        ) from None

    if record is None:
        return IntervalsConnectionResponse(connected=False, can_use_key=_may_use_key(db, athlete), can_connect=_can_connect())
    return IntervalsConnectionResponse(
        connected=True,
        kind=record.kind,
        can_use_key=record.kind == "key",
        can_connect=_can_connect(),
        intervals_athlete_id=record.intervals_athlete_id,
        status=record.status,
        last_sync_at=record.last_sync_at,
        last_successful_sync_at=record.last_successful_sync_at,
        last_error=record.last_error,
    )


@router.delete("/connection", response_model=IntervalsDisconnectResponse)
def disconnect(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    athlete = _current_athlete(db, user)
    try:
        disconnect_intervals(db, athlete)
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
            detail="Unable to remove the Intervals connection.",
        ) from None
    return IntervalsDisconnectResponse(message="Intervals connection removed.")
