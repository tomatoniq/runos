import os
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.auth.invites import create_invites, use_invite
from app.db.models import Base, InviteCode, User
from app.db.session import get_db
from main import app


class InviteTests(unittest.TestCase):
    def setUp(self):
        engine = create_engine("sqlite+pysqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
        Base.metadata.create_all(engine)
        self.db = sessionmaker(bind=engine, expire_on_commit=False)()
        app.dependency_overrides[get_db] = lambda: self.db
        self.client = TestClient(app)

    def tearDown(self):
        app.dependency_overrides.clear()
        self.db.close()

    def register(self, email="a@example.com", **extra):
        return self.client.post("/auth/register", json={"email": email, "password": "a long password", **extra})

    def test_a_code_makes_one_account_that_can_sign_in(self):
        (code,) = create_invites(self.db, 1)
        self.assertEqual(self.register(invite_code=code.lower().replace("-", " ")).status_code, 201)
        login = self.client.post("/auth/login", json={"email": "a@example.com", "password": "a long password"})
        self.assertEqual(login.status_code, 200)
        self.assertEqual(self.register("b@example.com", invite_code=code).status_code, 403)
        self.assertEqual(self.db.query(User).count(), 1)
        self.assertNotIn(code, [i.code_hash for i in self.db.query(InviteCode)])

    def test_no_account_without_a_real_code(self):
        self.assertEqual(self.register().status_code, 422)
        self.assertEqual(self.register(invite_code="ABCD-EFGH-JKMN").status_code, 403)
        self.assertEqual(self.db.query(User).count(), 0)

    def test_a_taken_email_does_not_use_up_the_code(self):
        first, second = create_invites(self.db, 2)
        self.register(invite_code=first)
        self.assertEqual(self.register(invite_code=second).status_code, 409)
        self.assertEqual(self.register("b@example.com", invite_code=second).status_code, 201)

    def test_a_code_cannot_be_claimed_twice(self):
        (code,) = create_invites(self.db, 1)
        self.register(invite_code=code)
        self.assertFalse(use_invite(self.db, code, self.db.query(User).one().id))

    def test_the_switch_still_closes_sign_ups(self):
        (code,) = create_invites(self.db, 1)
        with patch.dict(os.environ, {"SIGNUPS_ENABLED": "false"}):
            self.assertEqual(self.register(invite_code=code).status_code, 403)


if __name__ == "__main__":
    unittest.main()
