from datetime import datetime

from pydantic import BaseModel, Field, field_validator


class IntervalsConnectRequest(BaseModel):
    intervals_athlete_id: str = Field(min_length=1, max_length=100)
    api_key: str = Field(min_length=1)

    @field_validator("api_key", mode="before")
    @classmethod
    def sanitize_invalid_api_key_type(cls, value):
        # Prevent request validation errors from echoing malformed credential values.
        return value if isinstance(value, str) else ""


class IntervalsConnectResponse(BaseModel):
    connected: bool
    intervals_athlete_id: str
    status: str
    athlete_name: str | None = None


class IntervalsConnectionResponse(BaseModel):
    connected: bool
    kind: str | None = None
    can_use_key: bool = False
    can_connect: bool = False
    intervals_athlete_id: str | None = None
    status: str | None = None
    last_sync_at: datetime | None = None
    last_successful_sync_at: datetime | None = None
    last_error: str | None = None


class IntervalsDisconnectResponse(BaseModel):
    message: str
