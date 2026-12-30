import os
from datetime import datetime, timezone
from fastapi import APIRouter, Cookie, Depends, HTTPException, Response, status
from sqlalchemy.orm import Session

from app.auth.dependencies import get_current_user
from app.auth.schemas import (
    AthleteResponse,
    AthleteUpdateRequest,
    AuthResponse,
    LoginRequest,
    MessageResponse,
    PasswordResetConfirmRequest,
    PasswordResetRequest,
    RegisterRequest,
    VerifyEmailRequest,
)
from app.auth.service import (
    InviteError,
    authenticate_user,
    create_session,
    register_user,
    request_password_reset,
    reset_password,
    revoke_session,
    verify_email,
)
from app.db.models import AthleteMembership, User
from app.db.session import get_db


router = APIRouter(prefix="/auth", tags=["authentication"])


@router.post(
    "/register",
    response_model=MessageResponse,
    status_code=status.HTTP_201_CREATED,
)
def register(
    request: RegisterRequest,
    db: Session = Depends(get_db),
):
    if os.getenv("SIGNUPS_ENABLED", "true").lower() != "true":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="New accounts are closed at the moment.",
        )
    try:
        register_user(
            db,
            request.email,
            request.password,
            request.invite_code,
        )
    except InviteError as exc:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=str(exc),
        )
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=str(exc),
        )

    return MessageResponse(
        message="Your account is ready. You can sign in now."
    )


@router.post(
    "/login",
    response_model=AuthResponse,
)
def login(
    request: LoginRequest,
    response: Response,
    db: Session = Depends(get_db),
):
    user = authenticate_user(
        db,
        request.email,
        request.password,
    )

    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Your email or password isn't right.",
        )

    if not user.email_verified:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="You haven't verified your email address yet.",
        )

    token = create_session(db, user)

    response.set_cookie(
        key="session_token",
        value=token,
        httponly=True,
        secure=os.getenv("APP_BASE_URL", "").startswith("https://"),
        samesite="lax",
        max_age=60 * 60 * 24 * 30,
    )

    return AuthResponse(
        user_id=str(user.id),
        email=user.email,
        email_verified=user.email_verified,
    )


@router.post(
    "/logout",
    response_model=MessageResponse,
)
def logout(
    response: Response,
    session_token: str | None = Cookie(default=None),
    db: Session = Depends(get_db),
):
    if session_token:
        revoke_session(db, session_token)

    response.delete_cookie(
        key="session_token",
    )

    return MessageResponse(
        message="You're signed out.",
    )


@router.post(
    "/verify-email",
    response_model=MessageResponse,
)
def verify(
    request: VerifyEmailRequest,
    db: Session = Depends(get_db),
):
    if not verify_email(db, request.token):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Your verification link is invalid or has expired.",
        )

    return MessageResponse(
        message="Your email address is verified.",
    )


@router.post(
    "/password-reset/request",
    response_model=MessageResponse,
)
def password_reset_request(
    request: PasswordResetRequest,
    db: Session = Depends(get_db),
):
    request_password_reset(db, request.email)

    # Deliberately don't reveal whether the email exists.
    return MessageResponse(
        message="If you have an account with that email, we've sent you a link to reset your password.",
    )


@router.post(
    "/password-reset/confirm",
    response_model=MessageResponse,
)
def password_reset_confirm(
    request: PasswordResetConfirmRequest,
    db: Session = Depends(get_db),
):
    if not reset_password(
        db,
        request.token,
        request.new_password,
    ):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Your password reset link is invalid or has expired.",
        )

    return MessageResponse(
        message="Your password has been reset.",
    )


@router.get(
    "/me",
    response_model=AuthResponse,
)
def me(
    user: User = Depends(get_current_user),
):
    return AuthResponse(
        user_id=str(user.id),
        email=user.email,
        email_verified=user.email_verified,
    )
@router.get(
    "/athlete",
    response_model=AthleteResponse,
)
def athlete(
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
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

    athlete_record = membership.athlete

    return AthleteResponse(
        athlete_id=str(athlete_record.id),
        display_name=athlete_record.display_name,
        timezone=athlete_record.timezone,
        role=membership.role,
        membership_status=membership.status,
    )
@router.put(
    "/athlete",
    response_model=AthleteResponse,
)
def update_athlete(
    request: AthleteUpdateRequest,
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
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

    athlete_record = membership.athlete

    athlete_record.display_name = request.display_name.strip()
    athlete_record.timezone = request.timezone.strip()
    athlete_record.updated_at = datetime.now(timezone.utc)

    db.commit()
    db.refresh(athlete_record)

    return AthleteResponse(
        athlete_id=str(athlete_record.id),
        display_name=athlete_record.display_name,
        timezone=athlete_record.timezone,
        role=membership.role,
        membership_status=membership.status,
    )
