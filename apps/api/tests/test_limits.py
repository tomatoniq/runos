import os
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

os.environ.setdefault("DATABASE_URL", "sqlite+pysqlite:///:memory:")

from app import limits  # noqa: E402
from main import app  # noqa: E402


class FakeRedis:
    def __init__(self):
        self.counts, self.expiries = {}, {}

    async def incr(self, key):
        self.counts[key] = self.counts.get(key, 0) + 1
        return self.counts[key]

    async def expire(self, key, seconds):
        self.expiries[key] = seconds

    async def ttl(self, key):
        return self.expiries[key]


class BrokenRedis:
    async def incr(self, key):
        raise ConnectionError


class LimitTests(unittest.TestCase):
    def ask(self, client, ip="203.0.113.5"):
        return client.post("/auth/register", json={"email": "a@example.com", "password": "x" * 12}, headers={"X-Real-IP": ip})

    def test_visitor_is_limited_without_affecting_others(self):
        fake = FakeRedis()
        with patch.object(limits, "_client", fake):
            client = TestClient(app)
            codes = [self.ask(client).status_code for _ in range(12)]
            self.assertEqual(codes, [403] * 10 + [429] * 2)
            self.assertEqual(self.ask(client).headers["Retry-After"], "600")
            self.assertEqual(self.ask(client, "203.0.113.6").status_code, 403)
            self.assertEqual(fake.counts["limit:account:all"], 11)

    def test_redis_problem_lets_requests_through(self):
        with patch.object(limits, "_client", BrokenRedis()):
            self.assertEqual(self.ask(TestClient(app)).status_code, 403)

    def test_rules(self):
        self.assertEqual(limits.rule_for("POST", "/auth/login")[0], "login")
        self.assertEqual(limits.rule_for("GET", "/wrapped/shared/abc/routes")[0], "shared")
        self.assertEqual(limits.rule_for("GET", "/wrapped/2026")[0], "other")

    def test_signups_closed_unless_switched_on(self):
        client = TestClient(app)
        with patch.dict(os.environ, {"SIGNUPS_ENABLED": ""}), patch("app.auth.routes.register_user") as register:
            self.assertEqual(self.ask(client).status_code, 403)
            register.assert_not_called()
        with patch.dict(os.environ, {"SIGNUPS_ENABLED": "true"}), patch("app.auth.routes.register_user") as register:
            self.assertEqual(self.ask(client).status_code, 201)
            register.assert_called_once()
