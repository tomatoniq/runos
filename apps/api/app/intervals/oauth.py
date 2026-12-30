"""Connecting through Intervals' own sign-in: somebody presses Connect, says yes there, and comes back with a token.

It needs an application registered at https://intervals.icu/oauth/apply, and its INTERVALS_CLIENT_ID and
INTERVALS_CLIENT_SECRET. Without them the button isn't offered. Apps for more than one person may not collect API keys.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import secrets
from typing import Any
from urllib.parse import urlencode

import requests
from cryptography.fernet import InvalidToken
from fastapi import APIRouter, Cookie, Depends, HTTPException, status
from fastapi.responses import RedirectResponse
from sqlalchemy.orm import Session

from app.auth.dependencies import get_current_user
from app.db.models import User
from app.db.session import get_db
from app.intervals.client import SITE_URL
from app.intervals.routes import _current_athlete
from app.intervals.security import _fernet
from app.intervals.service import connect_intervals

router = APIRouter(prefix="/intervals/oauth", tags=["intervals"])

SCOPE = "ACTIVITY:READ"  # and nothing else: nothing is ever changed there
COOKIE = "intervals_connect"
GOOD_FOR_S = 15 * 60  # to say yes in


def configured() -> bool:
    return bool(os.getenv("INTERVALS_CLIENT_ID") and os.getenv("INTERVALS_CLIENT_SECRET"))


def _here(path: str) -> str:
    return os.getenv("APP_BASE_URL", "http://localhost:3000").rstrip("/") + path


def _back(result: str) -> RedirectResponse:
    answer = RedirectResponse(_here(f"/welcome?connect={result}"), status_code=status.HTTP_303_SEE_OTHER)
    answer.delete_cookie(COOKIE, path="/")
    return answer


@router.get("/start")
def start(user: User = Depends(get_current_user)):
    if not configured():
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail="Connecting isn't open yet.")
    state, verifier = secrets.token_urlsafe(24), secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    query = urlencode({
        "client_id": os.environ["INTERVALS_CLIENT_ID"], "redirect_uri": _here("/api/intervals/oauth/callback"), "scope": SCOPE,
        "state": state, "code_challenge": challenge, "code_challenge_method": "S256",
    })  # fmt: skip
    answer = RedirectResponse(f"{os.getenv('INTERVALS_SIGN_IN_URL', SITE_URL)}/oauth/authorize?{query}", status_code=status.HTTP_303_SEE_OTHER)
    # Kept by their own browser, sealed: whoever comes back has to be who left.
    sealed = _fernet().encrypt(json.dumps([state, verifier, str(user.id)]).encode()).decode()
    answer.set_cookie(COOKIE, sealed, max_age=GOOD_FOR_S, httponly=True, secure=_here("").startswith("https://"), samesite="lax", path="/")
    return answer


def _exchange(code: str, verifier: str) -> dict[str, Any]:
    response = requests.post(
        f"{SITE_URL}/api/oauth/token",
        data={
            "client_id": os.environ["INTERVALS_CLIENT_ID"], "client_secret": os.environ["INTERVALS_CLIENT_SECRET"],
            "code": code, "code_verifier": verifier, "redirect_uri": _here("/api/intervals/oauth/callback"),
        },  # fmt: skip
        timeout=15,
    )
    response.raise_for_status()
    return response.json()


@router.get("/callback")
def callback(
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
    intervals_connect: str | None = Cookie(default=None),
    user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
):
    if error or not code:
        return _back("declined")
    try:
        expected, verifier, who = json.loads(_fernet().decrypt((intervals_connect or "").encode(), ttl=GOOD_FOR_S))
    except (InvalidToken, ValueError):
        return _back("expired")
    if not state or not secrets.compare_digest(state, expected) or who != str(user.id):
        return _back("expired")
    try:
        given = _exchange(code, verifier)
        token, person = given["access_token"], given["athlete"]
        if "ACTIVITY" not in str(given.get("scope", SCOPE)):
            return _back("declined")  # they unticked the one thing it's for
        connect_intervals(db, _current_athlete(db, user), str(person["id"]), token, kind="oauth", intervals_athlete=person)
    except (requests.RequestException, KeyError, TypeError, ValueError):
        return _back("failed")
    return _back("done")
