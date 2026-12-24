"""Single-use invite codes: nobody can create an account without one.

To make more:  docker exec running-os-api-1 python -m app.auth.invites 5
"""

from __future__ import annotations

import secrets
import sys
from datetime import datetime, timezone
from uuid import UUID

from sqlalchemy import update
from sqlalchemy.orm import Session

from app.auth.security import hash_token
from app.db.models import InviteCode

ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"  # no look-alikes: I, L, O, 0, 1


def _hash(code: str) -> str:
    """However it was typed: any case, with or without the dashes."""
    return hash_token("".join(c for c in code.upper() if c.isalnum()))


def create_invites(db: Session, count: int) -> list[str]:
    codes = ["-".join("".join(secrets.choice(ALPHABET) for _ in range(4)) for _ in range(3)) for _ in range(count)]
    now = datetime.now(timezone.utc)
    db.add_all(InviteCode(code_hash=_hash(code), created_at=now) for code in codes)
    db.commit()
    return codes


def invite_is_open(db: Session, code: str) -> bool:
    invite = db.get(InviteCode, _hash(code))
    return invite is not None and invite.used_at is None


def use_invite(db: Session, code: str, user_id: UUID) -> bool:
    """Mark a code used, in the caller's transaction. False if someone else just used it."""
    claimed = db.execute(
        update(InviteCode)
        .where(InviteCode.code_hash == _hash(code), InviteCode.used_at.is_(None))
        .values(used_at=datetime.now(timezone.utc), used_by=user_id)
    )
    return claimed.rowcount == 1


if __name__ == "__main__":
    from app.db.session import SessionLocal

    with SessionLocal() as session:
        print("\n".join(create_invites(session, int(sys.argv[1]) if len(sys.argv) > 1 else 1)))
