import os


def send_verification_email(email: str, token: str) -> None:
    base_url = os.getenv("APP_BASE_URL", "http://localhost:3000")

    verification_url = (
        f"{base_url}/verify-email?token={token}"
    )

    print("=" * 60)
    print("DEVELOPMENT EMAIL")
    print(f"To: {email}")
    print("Subject: Verify your Running OS account")
    print()
    print(f"Verification URL: {verification_url}")
    print("=" * 60)


def send_password_reset_email(email: str, token: str) -> None:
    base_url = os.getenv("APP_BASE_URL", "http://localhost:3000")

    reset_url = (
        f"{base_url}/reset-password?token={token}"
    )

    print("=" * 60)
    print("DEVELOPMENT EMAIL")
    print(f"To: {email}")
    print("Subject: Reset your Running OS password")
    print()
    print(f"Password reset URL: {reset_url}")
    print("=" * 60)
