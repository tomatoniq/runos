import os
import unittest
from unittest.mock import patch

from cryptography.fernet import Fernet

from app.intervals.security import decrypt_api_key, encrypt_api_key


class IntervalsSecurityTests(unittest.TestCase):
    def test_encrypt_decrypt_round_trip(self):
        key = Fernet.generate_key().decode("ascii")
        with patch.dict(os.environ, {"INTERVALS_ENCRYPTION_KEY": key}):
            encrypted = encrypt_api_key("test-api-key")
            self.assertNotEqual(encrypted, "test-api-key")
            self.assertEqual(decrypt_api_key(encrypted), "test-api-key")

    def test_invalid_ciphertext_fails(self):
        key = Fernet.generate_key().decode("ascii")
        with patch.dict(os.environ, {"INTERVALS_ENCRYPTION_KEY": key}):
            with self.assertRaises(ValueError):
                decrypt_api_key("not-valid-ciphertext")

    def test_missing_key_fails_clearly(self):
        with patch.dict(os.environ):
            os.environ.pop("INTERVALS_ENCRYPTION_KEY", None)
            with self.assertRaisesRegex(RuntimeError, "INTERVALS_ENCRYPTION_KEY is required"):
                encrypt_api_key("test-api-key")
