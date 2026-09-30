import os

from cryptography.fernet import Fernet, InvalidToken


def _fernet() -> Fernet:
    key = os.getenv("INTERVALS_ENCRYPTION_KEY")
    if not key:
        raise RuntimeError(
            "INTERVALS_ENCRYPTION_KEY is required to encrypt or decrypt "
            "Intervals.icu API keys."
        )

    try:
        return Fernet(key.encode("ascii"))
    except (ValueError, UnicodeEncodeError) as exc:
        raise RuntimeError(
            "INTERVALS_ENCRYPTION_KEY must be a valid Fernet key."
        ) from exc


def encrypt_api_key(api_key: str) -> str:
    """Encrypt an Intervals.icu API key for storage."""
    return _fernet().encrypt(api_key.encode("utf-8")).decode("ascii")


def decrypt_api_key(encrypted_api_key: str) -> str:
    """Decrypt a stored Intervals.icu API key."""
    try:
        plaintext = _fernet().decrypt(encrypted_api_key.encode("ascii"))
    except (InvalidToken, UnicodeEncodeError) as exc:
        raise ValueError("Invalid encrypted Intervals.icu API key.") from exc

    return plaintext.decode("utf-8")
