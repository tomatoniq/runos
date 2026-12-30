from datetime import datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.db.models import (
    Athlete,
    AthleteMembership,
    EmailVerificationToken,
    PasswordResetToken,
    Session as DbSession,
    User,
)
from app.auth.invites import invite_is_open, use_invite
from app.auth.security import (
    generate_token,
    hash_password,
    hash_token,
    verify_password,
)
from app.email.service import (
    send_password_reset_email,
)


SESSION_DAYS = 30
RESET_HOURS = 1


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def normalize_email(email: str) -> str:
    return email.strip().lower()


class InviteError(ValueError):
    """The invite code is wrong or already used."""


def register_user(
    db: Session,
    email: str,
    password: str,
    invite_code: str,
) -> User:
    """Create an account with an invite code. The code vouches for the person, so no email check."""
    # Checked first, so only someone with a code can find out whether an email has an account.
    if not invite_is_open(db, invite_code):
        raise InviteError("That invite code isn't valid, or it has already been used.")

    email = normalize_email(email)

    existing = db.scalar(
        select(User).where(User.email == email)
    )

    if existing is not None:
        raise ValueError("You already have an account with that email. Try signing in.")

    user = User(
        email=email,
        password_hash=hash_password(password),
        email_verified=True,
        is_active=True,
        created_at=utc_now(),
        updated_at=utc_now(),
    )

    db.add(user)
    db.flush()

    athlete = Athlete(
        display_name=email.split("@")[0],
        timezone="Australia/Melbourne",
        created_at=utc_now(),
        updated_at=utc_now(),
    )

    db.add(athlete)
    db.flush()

    membership = AthleteMembership(
        athlete_id=athlete.id,
        user_id=user.id,
        role="athlete",
        status="active",
        joined_at=utc_now(),
        created_at=utc_now(),
        updated_at=utc_now(),
    )

    db.add(membership)

    if not use_invite(db, invite_code, user.id):
        db.rollback()
        raise InviteError("That invite code isn't valid, or it has already been used.")

    db.commit()
    db.refresh(user)

    return user


def authenticate_user(
    db: Session,
    email: str,
    password: str,
) -> User | None:
    email = normalize_email(email)

    user = db.scalar(
        select(User).where(User.email == email)
    )

    if user is None or not user.is_active:
        return None

    if not verify_password(password, user.password_hash):
        return None

    return user


def create_session(
    db: Session,
    user: User,
) -> str:
    raw_token = generate_token()

    session = DbSession(
        user_id=user.id,
        token_hash=hash_token(raw_token),
        expires_at=utc_now() + timedelta(days=SESSION_DAYS),
    )

    db.add(session)
    db.commit()

    return raw_token


def get_user_from_session(
    db: Session,
    raw_token: str,
) -> User | None:
    token_hash = hash_token(raw_token)

    session = db.scalar(
        select(DbSession).where(
            DbSession.token_hash == token_hash,
            DbSession.revoked_at.is_(None),
            DbSession.expires_at > utc_now(),
        )
    )

    if session is None:
        return None

    user = db.get(User, session.user_id)

    if user is None or not user.is_active:
        return None

    session.last_used_at = utc_now()
    db.commit()

    return user


def revoke_session(
    db: Session,
    raw_token: str,
) -> None:
    token_hash = hash_token(raw_token)

    session = db.scalar(
        select(DbSession).where(
            DbSession.token_hash == token_hash,
            DbSession.revoked_at.is_(None),
        )
    )

    if session is not None:
        session.revoked_at = utc_now()
        db.commit()


def verify_email(
    db: Session,
    raw_token: str,
) -> bool:
    token_hash = hash_token(raw_token)

    record = db.scalar(
        select(EmailVerificationToken).where(
            EmailVerificationToken.token_hash == token_hash,
            EmailVerificationToken.used_at.is_(None),
            EmailVerificationToken.expires_at > utc_now(),
        )
    )

    if record is None:
        return False

    user = db.get(User, record.user_id)

    if user is None:
        return False

    user.email_verified = True
    user.updated_at = utc_now()
    record.used_at = utc_now()

    db.commit()

    return True


def request_password_reset(
    db: Session,
    email: str,
) -> None:
    email = normalize_email(email)

    user = db.scalar(
        select(User).where(User.email == email)
    )

    if user is None or not user.is_active:
        return

    raw_token = generate_token()

    record = PasswordResetToken(
        user_id=user.id,
        token_hash=hash_token(raw_token),
        expires_at=utc_now() + timedelta(hours=RESET_HOURS),
    )

    db.add(record)
    db.commit()

    send_password_reset_email(user.email, raw_token)


def reset_password(
    db: Session,
    raw_token: str,
    new_password: str,
) -> bool:
    token_hash = hash_token(raw_token)

    record = db.scalar(
        select(PasswordResetToken).where(
            PasswordResetToken.token_hash == token_hash,
            PasswordResetToken.used_at.is_(None),
            PasswordResetToken.expires_at > utc_now(),
        )
    )

    if record is None:
        return False

    user = db.get(User, record.user_id)

    if user is None:
        return False

    user.password_hash = hash_password(new_password)
    user.updated_at = utc_now()
    record.used_at = utc_now()

    # Invalidate all existing sessions after a password reset.
    sessions = db.scalars(
        select(DbSession).where(
            DbSession.user_id == user.id,
            DbSession.revoked_at.is_(None),
        )
    )

    for session in sessions:
        session.revoked_at = utc_now()

    db.commit()

    return True
