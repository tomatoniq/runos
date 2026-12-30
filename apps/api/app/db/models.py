from datetime import date, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import Boolean, Date, DateTime, Float, ForeignKey, Index, Integer, JSON, LargeBinary, String, Text, UniqueConstraint, Uuid
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .base import Base, UUIDMixin, TimestampMixin


class User(UUIDMixin, TimestampMixin, Base):
    __tablename__ = "users"

    email: Mapped[str] = mapped_column(
        String(320),
        unique=True,
        nullable=False,
        index=True,
    )

    password_hash: Mapped[str] = mapped_column(
        Text,
        nullable=False,
    )

    email_verified: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=False,
    )

    is_active: Mapped[bool] = mapped_column(
        Boolean,
        nullable=False,
        default=True,
    )

    memberships: Mapped[list["AthleteMembership"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
    )

    sessions: Mapped[list["Session"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
    )

    email_verification_tokens: Mapped[list["EmailVerificationToken"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
    )

    password_reset_tokens: Mapped[list["PasswordResetToken"]] = relationship(
        back_populates="user",
        cascade="all, delete-orphan",
    )


class Athlete(UUIDMixin, TimestampMixin, Base):
    __tablename__ = "athletes"

    display_name: Mapped[str] = mapped_column(
        String(200),
        nullable=False,
    )

    timezone: Mapped[str] = mapped_column(
        String(64),
        nullable=False,
        default="Australia/Melbourne",
    )

    memberships: Mapped[list["AthleteMembership"]] = relationship(
        back_populates="athlete",
        cascade="all, delete-orphan",
    )

    intervals_connection: Mapped["IntervalsConnection | None"] = relationship(
        back_populates="athlete",
        uselist=False,
        cascade="all, delete-orphan",
    )

    activities: Mapped[list["Activity"]] = relationship(
        back_populates="athlete",
        cascade="all, delete-orphan",
    )

    intervals_activity_imports: Mapped[list["IntervalsActivityImport"]] = relationship(
        back_populates="athlete",
        cascade="all, delete-orphan",
    )


class IntervalsConnection(UUIDMixin, TimestampMixin, Base):
    __tablename__ = "intervals_connections"

    athlete_id: Mapped[UUID] = mapped_column(
        Uuid,
        ForeignKey("athletes.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
        index=True,
    )

    intervals_athlete_id: Mapped[str] = mapped_column(
        String(100),
        nullable=False,
    )

    # Their own API key ("key"), or what Intervals gave us when they pressed Connect ("oauth").
    kind: Mapped[str] = mapped_column(String(10), nullable=False, default="key", server_default="key")
    encrypted_api_key: Mapped[str] = mapped_column(
        Text,
        nullable=False,
    )

    status: Mapped[str] = mapped_column(
        String(30),
        nullable=False,
        default="active",
    )

    last_sync_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    last_successful_sync_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    last_error: Mapped[str | None] = mapped_column(
        Text,
        nullable=True,
    )

    athlete: Mapped["Athlete"] = relationship(
        back_populates="intervals_connection",
    )


class IntervalsActivityImport(UUIDMixin, TimestampMixin, Base):
    """Durable progress for the athlete's bounded Intervals history import."""

    __tablename__ = "intervals_activity_imports"
    __table_args__ = (
        UniqueConstraint(
            "athlete_id",
            "source",
            name="uq_intervals_activity_imports_athlete_source",
        ),
    )

    athlete_id: Mapped[UUID] = mapped_column(
        Uuid,
        ForeignKey("athletes.id", ondelete="CASCADE"),
        nullable=False,
    )
    source: Mapped[str] = mapped_column(String(50), nullable=False)
    start_date: Mapped[date] = mapped_column(Date, nullable=False)
    end_date: Mapped[date] = mapped_column(Date, nullable=False)
    next_window_start: Mapped[date] = mapped_column(Date, nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False)
    completed_windows: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    activities_fetched: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    activities_inserted: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    activities_updated: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    failures: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_error: Mapped[str | None] = mapped_column(Text, nullable=True)

    athlete: Mapped["Athlete"] = relationship(back_populates="intervals_activity_imports")


class Activity(UUIDMixin, TimestampMixin, Base):
    __tablename__ = "activities"
    __table_args__ = (
        Index("ix_activities_athlete_started_at", "athlete_id", "started_at"),
        UniqueConstraint(
            "athlete_id",
            "source",
            "external_id",
            name="uq_activities_athlete_source_external_id",
        ),
    )

    athlete_id: Mapped[UUID] = mapped_column(
        Uuid,
        ForeignKey("athletes.id", ondelete="CASCADE"),
        nullable=False,
    )
    source: Mapped[str] = mapped_column(String(50), nullable=False)
    external_id: Mapped[str] = mapped_column(String(100), nullable=False)
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    name: Mapped[str | None] = mapped_column(Text, nullable=True)
    activity_type: Mapped[str | None] = mapped_column(String(100), nullable=True)
    elapsed_time_seconds: Mapped[int | None] = mapped_column(Integer, nullable=True)
    moving_time_seconds: Mapped[int | None] = mapped_column(Integer, nullable=True)
    distance_meters: Mapped[float | None] = mapped_column(Float, nullable=True)
    elevation_gain_meters: Mapped[float | None] = mapped_column(Float, nullable=True)
    calories: Mapped[float | None] = mapped_column(Float, nullable=True)
    average_heart_rate: Mapped[float | None] = mapped_column(Float, nullable=True)
    maximum_heart_rate: Mapped[float | None] = mapped_column(Float, nullable=True)
    average_power_watts: Mapped[float | None] = mapped_column(Float, nullable=True)
    maximum_power_watts: Mapped[float | None] = mapped_column(Float, nullable=True)
    source_data: Mapped[dict[str, Any]] = mapped_column(
        JSON().with_variant(JSONB(), "postgresql"),
        nullable=False,
    )

    athlete: Mapped["Athlete"] = relationship(back_populates="activities")


class MetricDefinition(UUIDMixin, TimestampMixin, Base):
    __tablename__ = "metric_definitions"
    __table_args__ = (
        UniqueConstraint("key", name="uq_metric_definitions_key"),
    )

    key: Mapped[str] = mapped_column(String(150), nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    scope: Mapped[str] = mapped_column(String(50), nullable=False)
    unit: Mapped[str] = mapped_column(String(50), nullable=False)
    aggregation: Mapped[str] = mapped_column(String(30), nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)


class AthleteMembership(UUIDMixin, TimestampMixin, Base):
    __tablename__ = "athlete_memberships"

    athlete_id: Mapped[UUID] = mapped_column(
        Uuid,
        ForeignKey("athletes.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    user_id: Mapped[UUID] = mapped_column(
        Uuid,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    role: Mapped[str] = mapped_column(
        String(50),
        nullable=False,
    )

    status: Mapped[str] = mapped_column(
        String(30),
        nullable=False,
        default="active",
    )

    joined_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    athlete: Mapped["Athlete"] = relationship(
        back_populates="memberships",
    )

    user: Mapped["User"] = relationship(
        back_populates="memberships",
    )


class Session(UUIDMixin, Base):
    __tablename__ = "sessions"

    user_id: Mapped[UUID] = mapped_column(
        Uuid,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    token_hash: Mapped[str] = mapped_column(
        String(128),
        unique=True,
        nullable=False,
    )

    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        index=True,
    )

    last_used_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    revoked_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    user: Mapped["User"] = relationship(
        back_populates="sessions",
    )


class EmailVerificationToken(UUIDMixin, Base):
    __tablename__ = "email_verification_tokens"

    user_id: Mapped[UUID] = mapped_column(
        Uuid,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    token_hash: Mapped[str] = mapped_column(
        String(128),
        unique=True,
        nullable=False,
    )

    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        index=True,
    )

    used_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    user: Mapped["User"] = relationship(
        back_populates="email_verification_tokens",
    )


class PasswordResetToken(UUIDMixin, Base):
    __tablename__ = "password_reset_tokens"

    user_id: Mapped[UUID] = mapped_column(
        Uuid,
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )

    token_hash: Mapped[str] = mapped_column(
        String(128),
        unique=True,
        nullable=False,
    )

    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        index=True,
    )

    used_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    user: Mapped["User"] = relationship(
        back_populates="password_reset_tokens",
    )


class ActivityLocation(Base):
    """Approximate location of an activity (centre of its route, rounded to ~1 km).

    ``has_gps`` is False for activities with no route (e.g. treadmill runs), so they
    aren't fetched again.
    """

    __tablename__ = "activity_locations"

    activity_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("activities.id", ondelete="CASCADE"), primary_key=True
    )
    has_gps: Mapped[bool] = mapped_column(Boolean, nullable=False)
    lat: Mapped[float | None] = mapped_column(Float, nullable=True)
    lng: Mapped[float | None] = mapped_column(Float, nullable=True)
    # Simplified route (see app/wrapped/tracks.py): None = not fetched yet, "" = nothing usable.
    track: Mapped[str | None] = mapped_column(Text, nullable=True, deferred=True)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class PlaceName(UUIDMixin, TimestampMixin, Base):
    """A name the athlete chose for a place, overriding names guessed from run titles.

    Applies to any place whose centre is within ~30 km of (lat, lng).
    """

    __tablename__ = "place_names"

    athlete_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("athletes.id", ondelete="CASCADE"), nullable=False, index=True
    )
    lat: Mapped[float] = mapped_column(Float, nullable=False)
    lng: Mapped[float] = mapped_column(Float, nullable=False)
    name: Mapped[str] = mapped_column(String(100), nullable=False)


class CityWater(Base):
    """Water outlines around a city, from OpenStreetMap (see app/wrapped/water.py)."""

    __tablename__ = "city_water"

    lat: Mapped[float] = mapped_column(Float, primary_key=True)
    lng: Mapped[float] = mapped_column(Float, primary_key=True)
    data: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class WrappedShare(UUIDMixin, TimestampMixin, Base):
    """A public link to one year's wrapped. Deleting the row turns the link off."""

    __tablename__ = "wrapped_shares"
    __table_args__ = (UniqueConstraint("athlete_id", "year", name="uq_wrapped_shares_athlete_year"),)

    athlete_id: Mapped[UUID] = mapped_column(Uuid, ForeignKey("athletes.id", ondelete="CASCADE"), nullable=False)
    year: Mapped[int] = mapped_column(Integer, nullable=False)
    token: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    include_maps: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)  # follows from hidden
    hidden: Mapped[list[str]] = mapped_column(JSON, nullable=False, default=list)  # parts left out (see share.py)


class InviteCode(Base):
    """A single-use code that lets one person create an account. Only its hash is kept."""

    __tablename__ = "invite_codes"

    code_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    used_by: Mapped[UUID | None] = mapped_column(Uuid, ForeignKey("users.id", ondelete="SET NULL"))


class RunWeather(Base):
    """Weather during an outdoor run, from Open-Meteo (see app/wrapped/weather.py)."""

    __tablename__ = "run_weather"

    activity_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("activities.id", ondelete="CASCADE"), primary_key=True
    )
    start_temp_c: Mapped[float | None] = mapped_column(Float, nullable=True)  # none: saved before this was added
    temp_c: Mapped[float] = mapped_column(Float, nullable=False)  # average over the run
    feels_c: Mapped[float] = mapped_column(Float, nullable=False)
    rain_mm: Mapped[float] = mapped_column(Float, nullable=False)
    snow_cm: Mapped[float] = mapped_column(Float, nullable=False)
    snow_depth_cm: Mapped[float] = mapped_column(Float, nullable=False)
    cloud_pct: Mapped[float] = mapped_column(Float, nullable=False)
    wind_kmh: Mapped[float] = mapped_column(Float, nullable=False)
    daylight: Mapped[bool] = mapped_column(Boolean, nullable=False)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class RunSpeed(Base):
    """Seconds spent at each speed during a run (see app/wrapped/intensity.py). Empty = none recorded."""

    __tablename__ = "run_speeds"

    activity_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("activities.id", ondelete="CASCADE"), primary_key=True
    )
    bins: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class RaceRecording(Base):
    """The recording of a year's best race, condensed (see app/wrapped/best_race.py). Empty = no route recorded."""

    __tablename__ = "race_recordings"

    activity_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("activities.id", ondelete="CASCADE"), primary_key=True
    )
    data: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class RunTerrain(Base):
    """What a run went through, in 3D, with the run laid over it (see app/wrapped/terrain.py). Empty = no route recorded."""

    __tablename__ = "run_terrain"

    activity_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("activities.id", ondelete="CASCADE"), primary_key=True
    )
    data: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class RunPower(Base):
    """Seconds spent at each watt during a run. Empty = no power recorded."""

    __tablename__ = "run_powers"

    activity_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("activities.id", ondelete="CASCADE"), primary_key=True
    )
    bins: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)


class AthleteSettings(Base):
    """What somebody chose when they set up (see app/welcome)."""

    __tablename__ = "athlete_settings"

    athlete_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("athletes.id", ondelete="CASCADE"), primary_key=True
    )
    intensity_by: Mapped[str | None] = mapped_column(String(10), nullable=True)  # "power" or "pace"; none: whichever there is
    threshold_pace_s: Mapped[int | None] = mapped_column(Integer, nullable=True)  # seconds per km; none: worked out from races
    easy_to: Mapped[int | None] = mapped_column(Integer, nullable=True)  # where easy ends, in watts or seconds per km as above; none: a usual share of threshold
    welcomed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class RunReadings(Base):
    """A run's readings, compressed, when it came from somebody's own file (see app/welcome/garmin.py)."""

    __tablename__ = "run_readings"

    activity_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("activities.id", ondelete="CASCADE"), primary_key=True
    )
    data: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)


class PowerThreshold(Base):
    """A threshold power set by hand, from a local date until the next one. Replaces Intervals' own."""

    __tablename__ = "power_thresholds"

    athlete_id: Mapped[UUID] = mapped_column(
        Uuid, ForeignKey("athletes.id", ondelete="CASCADE"), primary_key=True
    )
    starts_on: Mapped[date] = mapped_column(Date, primary_key=True)
    watts: Mapped[int] = mapped_column(Integer, nullable=False)
