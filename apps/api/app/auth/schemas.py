from pydantic import BaseModel, EmailStr, Field


class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=12, max_length=128)
    invite_code: str = Field(min_length=1, max_length=40)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str


class AuthResponse(BaseModel):
    user_id: str
    email: EmailStr
    email_verified: bool


class MessageResponse(BaseModel):
    message: str


class VerifyEmailRequest(BaseModel):
    token: str


class PasswordResetRequest(BaseModel):
    email: EmailStr


class PasswordResetConfirmRequest(BaseModel):
    token: str
    new_password: str = Field(min_length=12, max_length=128)

class AthleteResponse(BaseModel):
    athlete_id: str
    display_name: str
    timezone: str
    role: str
    membership_status: str

class AthleteUpdateRequest(BaseModel):
    display_name: str = Field(min_length=1, max_length=200)
    timezone: str = Field(min_length=1, max_length=64)
