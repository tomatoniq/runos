import os
import unittest
from datetime import datetime, timezone
from unittest.mock import patch

from cryptography.fernet import Fernet
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

os.environ["DATABASE_URL"] = "sqlite+pysqlite:///:memory:"
os.environ["INTERVALS_ENCRYPTION_KEY"] = Fernet.generate_key().decode("ascii")

from app.auth.dependencies import get_current_user  # noqa: E402
from app.db.base import Base  # noqa: E402
from app.db.models import (  # noqa: E402
    Activity,
    Athlete,
    AthleteMembership,
    IntervalsConnection,
    User,
)
from app.db.session import get_db  # noqa: E402
from app.intervals.client import IntervalsAPIError  # noqa: E402
from app.intervals.security import decrypt_api_key, encrypt_api_key  # noqa: E402
from main import app  # noqa: E402


class IntervalsRoutesTests(unittest.TestCase):
    def setUp(self):
        self.engine = create_engine(
            "sqlite+pysqlite://",
            connect_args={"check_same_thread": False},
            poolclass=StaticPool,
        )
        Base.metadata.create_all(self.engine)
        self.Session = sessionmaker(bind=self.engine, expire_on_commit=False)
        self.db = self.Session()
        now = datetime.now(timezone.utc)
        self.user = User(
            email="runner@example.test",
            password_hash="unused",
            email_verified=True,
            is_active=True,
            created_at=now,
            updated_at=now,
        )
        self.athlete = Athlete(
            display_name="Runner",
            timezone="UTC",
            created_at=now,
            updated_at=now,
        )
        self.db.add_all([self.user, self.athlete])
        self.db.flush()
        self.db.add(
            AthleteMembership(
                user_id=self.user.id,
                athlete_id=self.athlete.id,
                role="athlete",
                status="active",
                joined_at=now,
                created_at=now,
                updated_at=now,
            )
        )
        # Somebody whose runs came in with their own key, who may give a new one.
        self.first_run = Activity(athlete_id=self.athlete.id, source="intervals_icu", external_id="r1", started_at=now, activity_type="Run", source_data={}, created_at=now, updated_at=now)
        self.db.add(self.first_run)
        self.db.commit()

        def override_db():
            with self.Session() as db:
                yield db

        app.dependency_overrides.clear()
        app.dependency_overrides[get_db] = override_db
        app.dependency_overrides[get_current_user] = lambda: self.user
        self.client = TestClient(app)

    def tearDown(self):
        app.dependency_overrides.clear()
        self.db.close()
        Base.metadata.drop_all(self.engine)
        self.engine.dispose()

    def _connection(self, athlete_id=None):
        return (
            self.db.query(IntervalsConnection)
            .filter(IntervalsConnection.athlete_id == (athlete_id or self.athlete.id))
            .one_or_none()
        )

    def test_a_new_person_cannot_hand_over_a_key(self):
        self.db.delete(self.first_run)
        self.db.commit()
        response = self.client.post("/intervals/connect", json={"intervals_athlete_id": "i123", "api_key": "their-key"})
        self.assertEqual(response.status_code, 403)
        self.assertIsNone(self._connection())
        self.assertFalse(self.client.get("/intervals/connection").json()["can_use_key"])

    @patch("app.intervals.service.IntervalsClient")
    def test_successful_connect_encrypts_key_and_does_not_return_it(self, client_class):
        api_key = "private-api-key"
        client_class.return_value.get_athlete.return_value = {
            "id": "i123",
            "name": "Intervals Runner",
        }

        response = self.client.post(
            "/intervals/connect",
            json={"intervals_athlete_id": "i123", "api_key": api_key},
        )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {
            "connected": True,
            "intervals_athlete_id": "i123",
            "status": "active",
            "athlete_name": "Intervals Runner",
        })
        self.assertNotIn(api_key, response.text)
        connection = self._connection()
        self.assertIsNotNone(connection)
        self.assertNotEqual(connection.encrypted_api_key, api_key)
        self.assertEqual(decrypt_api_key(connection.encrypted_api_key), api_key)
        client_class.return_value.get_athlete.assert_called_once_with("i123")

    def test_malformed_api_key_is_not_echoed_by_validation_response(self):
        response = self.client.post(
            "/intervals/connect",
            json={
                "intervals_athlete_id": "i123",
                "api_key": ["private-api-key"],
            },
        )

        self.assertEqual(response.status_code, 422)
        self.assertNotIn("private-api-key", response.text)
        self.assertIsNone(self._connection())

    @patch("app.intervals.service.IntervalsClient")
    def test_invalid_credentials_do_not_create_connection(self, client_class):
        client_class.return_value.get_athlete.side_effect = IntervalsAPIError(401)

        response = self.client.post(
            "/intervals/connect",
            json={"intervals_athlete_id": "bad-id", "api_key": "private-api-key"},
        )

        self.assertEqual(response.status_code, 401)
        self.assertNotIn("private-api-key", response.text)
        self.assertIsNone(self._connection())

    @patch("app.intervals.service.IntervalsClient")
    def test_existing_connection_is_replaced_only_after_validation(self, client_class):
        original_key = "old-private-key"
        old_connection = IntervalsConnection(
            athlete_id=self.athlete.id,
            intervals_athlete_id="old-athlete",
            encrypted_api_key=encrypt_api_key(original_key),
            status="active",
            last_error="previous sync error",
            created_at=datetime.now(timezone.utc),
            updated_at=datetime.now(timezone.utc),
        )
        self.db.add(old_connection)
        self.db.commit()
        original_id = old_connection.id
        original_ciphertext = old_connection.encrypted_api_key

        client_class.return_value.get_athlete.side_effect = IntervalsAPIError(401)
        failed = self.client.post(
            "/intervals/connect",
            json={"intervals_athlete_id": "new-athlete", "api_key": "new-private-key"},
        )
        self.assertEqual(failed.status_code, 401)
        self.db.expire_all()
        unchanged = self._connection()
        self.assertEqual(unchanged.id, original_id)
        self.assertEqual(unchanged.intervals_athlete_id, "old-athlete")
        self.assertEqual(unchanged.encrypted_api_key, original_ciphertext)
        self.assertEqual(unchanged.last_error, "previous sync error")

        client_class.return_value.get_athlete.side_effect = None
        client_class.return_value.get_athlete.return_value = {"name": "New Runner"}
        succeeded = self.client.post(
            "/intervals/connect",
            json={"intervals_athlete_id": "new-athlete", "api_key": "new-private-key"},
        )
        self.assertEqual(succeeded.status_code, 200)
        self.db.expire_all()
        replaced = self._connection()
        self.assertEqual(replaced.id, original_id)
        self.assertEqual(replaced.intervals_athlete_id, "new-athlete")
        self.assertEqual(decrypt_api_key(replaced.encrypted_api_key), "new-private-key")
        self.assertIsNone(replaced.last_error)

    def test_get_connection_does_not_expose_credentials(self):
        api_key = "private-api-key"
        ciphertext = encrypt_api_key(api_key)
        self.db.add(IntervalsConnection(
            athlete_id=self.athlete.id,
            intervals_athlete_id="i123",
            encrypted_api_key=ciphertext,
            status="active",
            last_error=None,
            created_at=datetime.now(timezone.utc),
            updated_at=datetime.now(timezone.utc),
        ))
        self.db.commit()

        response = self.client.get("/intervals/connection")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["connected"], True)
        self.assertEqual(response.json()["intervals_athlete_id"], "i123")
        self.assertNotIn(api_key, response.text)
        self.assertNotIn(ciphertext, response.text)
        self.assertNotIn("api_key", response.json())
        self.assertNotIn("encrypted_api_key", response.json())

    def test_delete_removes_connection(self):
        self.db.add(IntervalsConnection(
            athlete_id=self.athlete.id,
            intervals_athlete_id="i123",
            encrypted_api_key=encrypt_api_key("private-api-key"),
            status="active",
            last_error=None,
            created_at=datetime.now(timezone.utc),
            updated_at=datetime.now(timezone.utc),
        ))
        self.db.commit()

        response = self.client.delete("/intervals/connection")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json(), {"message": "Intervals connection removed."})
        self.db.expire_all()
        self.assertIsNone(self._connection())

    def test_unauthenticated_endpoints_are_rejected(self):
        app.dependency_overrides.pop(get_current_user)
        for method, path, kwargs in (
            ("get", "/intervals/connection", {}),
            ("post", "/intervals/connect", {"json": {"intervals_athlete_id": "i1", "api_key": "key"}}),
            ("delete", "/intervals/connection", {}),
        ):
            with self.subTest(method=method):
                response = getattr(self.client, method)(path, **kwargs)
                self.assertEqual(response.status_code, 401)

    def test_user_without_active_membership_cannot_access_other_athletes_connection(self):
        now = datetime.now(timezone.utc)
        other_user = User(
            email="inactive-member@example.test",
            password_hash="unused",
            email_verified=True,
            is_active=True,
            created_at=now,
            updated_at=now,
        )
        other_athlete = Athlete(
            display_name="Private Athlete",
            timezone="UTC",
            created_at=now,
            updated_at=now,
        )
        self.db.add_all([other_user, other_athlete])
        self.db.flush()
        self.db.add(AthleteMembership(
            user_id=other_user.id,
            athlete_id=other_athlete.id,
            role="athlete",
            status="inactive",
            joined_at=now,
            created_at=now,
            updated_at=now,
        ))
        self.db.add(IntervalsConnection(
            athlete_id=other_athlete.id,
            intervals_athlete_id="secret-athlete-id",
            encrypted_api_key=encrypt_api_key("other-private-key"),
            status="active",
            last_error=None,
            created_at=now,
            updated_at=now,
        ))
        self.db.commit()
        app.dependency_overrides[get_current_user] = lambda: other_user

        response = self.client.get("/intervals/connection")

        self.assertEqual(response.status_code, 404)
        self.assertNotIn("secret-athlete-id", response.text)

    @patch("app.intervals.service.IntervalsClient")
    def test_intervals_network_failure_returns_502(self, client_class):
        import requests

        client_class.return_value.get_athlete.side_effect = requests.Timeout("private-api-key")

        response = self.client.post(
            "/intervals/connect",
            json={"intervals_athlete_id": "i123", "api_key": "private-api-key"},
        )

        self.assertEqual(response.status_code, 502)
        self.assertNotIn("private-api-key", response.text)
        self.assertIsNone(self._connection())

    @patch("app.intervals.service.IntervalsClient")
    def test_invalid_intervals_response_returns_502(self, client_class):
        client_class.return_value.get_athlete.return_value = ["unexpected", "shape"]

        response = self.client.post(
            "/intervals/connect",
            json={"intervals_athlete_id": "i123", "api_key": "private-api-key"},
        )

        self.assertEqual(response.status_code, 502)
        self.assertNotIn("private-api-key", response.text)
        self.assertIsNone(self._connection())

    @patch("app.intervals.service.IntervalsClient")
    def test_intervals_server_failure_returns_502(self, client_class):
        client_class.return_value.get_athlete.side_effect = IntervalsAPIError(503)

        response = self.client.post(
            "/intervals/connect",
            json={"intervals_athlete_id": "i123", "api_key": "private-api-key"},
        )

        self.assertEqual(response.status_code, 502)
        self.assertNotIn("private-api-key", response.text)
        self.assertIsNone(self._connection())


if __name__ == "__main__":
    unittest.main()
