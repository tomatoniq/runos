"""Request limits, so one visitor (or a flood of them) can't tie up the server.

Counts live in Redis. If Redis is unavailable requests are let through: a broken
counter shouldn't take the site down.
"""

from __future__ import annotations

import ipaddress
import logging
import os
import re

from fastapi import Request
from fastapi.responses import JSONResponse

log = logging.getLogger("limits")

# (name, method, path, requests per visitor, requests from everyone, per seconds). First match wins.
RULES = [
    ("login", "POST", r"/auth/login", 10, 200, 600),
    ("reset", "POST", r"/auth/password-reset/request", 5, 30, 3600),
    ("account", "POST", r"/auth/(register|verify-email|password-reset/confirm)", 10, 100, 600),
    ("sync", "POST", r"/wrapped/(refresh|resync)", 30, 200, 600),
    ("welcome", "GET", r"/welcome/(source|races)", 90, 600, 600),
    ("shared", "GET", r"/wrapped/shared/.*", 60, 3000, 600),
    ("other", None, r".*", 300, 3000, 60),
]
RULES = [(name, method, re.compile(path), one, everyone, secs) for name, method, path, one, everyone, secs in RULES]

_client = None


def _redis():
    global _client
    url = os.getenv("REDIS_URL")
    if _client is None and url:
        import redis.asyncio as redis

        _client = redis.from_url(url, socket_timeout=0.3, socket_connect_timeout=0.3)
    return _client


def visitor(request: Request) -> str:
    """The visitor's address. Caddy sets X-Real-IP itself, replacing anything the visitor sent."""
    raw = request.headers.get("x-real-ip") or (request.client.host if request.client else "")
    try:
        address = ipaddress.ip_address(raw)
    except ValueError:
        return "unknown"
    # One home or server usually controls a whole IPv6 /64.
    return str(ipaddress.ip_network(f"{address}/64", strict=False)) if address.version == 6 else str(address)


def rule_for(method: str, path: str):
    return next(r for r in RULES if (r[1] is None or r[1] == method) and r[2].fullmatch(path))


async def limit_requests(request: Request, call_next):
    client = _redis()
    if client is None or request.url.path == "/health":
        return await call_next(request)
    name, _, _, one, everyone, seconds = rule_for(request.method, request.url.path)
    wait = 0
    try:
        for key, allowed in ((f"limit:{name}:{visitor(request)}", one), (f"limit:{name}:all", everyone)):
            count = await client.incr(key)
            if count == 1:
                await client.expire(key, seconds)
            if count > allowed:
                wait = max(1, await client.ttl(key))
                if count == allowed + 1:
                    log.warning("limit reached: %s", key)
                break  # a blocked visitor doesn't use up everyone's allowance
    except Exception:
        log.warning("request limits unavailable")
    if wait:
        return JSONResponse(
            {"detail": "Too many requests. Please wait a few minutes and try again."},
            status_code=429,
            headers={"Retry-After": str(wait)},
        )
    return await call_next(request)
