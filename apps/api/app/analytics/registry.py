"""Python implementations for metrics available to the calculation service."""

from collections.abc import Callable, Mapping
from types import MappingProxyType

from app.db.models import Activity


def activity_distance_meters(activity: Activity) -> float | None:
    """Return the recorded activity distance in meters without transformation."""
    return activity.distance_meters


def activity_elapsed_time(activity: Activity) -> int | None:
    """Return the recorded elapsed time in seconds."""
    return activity.elapsed_time_seconds


def activity_moving_time(activity: Activity) -> int | None:
    """Return the recorded moving time in seconds."""
    return activity.moving_time_seconds


def activity_average_speed(activity: Activity) -> float | None:
    """Calculate average speed in meters per second from normalized fields."""
    distance = activity.distance_meters
    elapsed_time = activity.elapsed_time_seconds
    if distance is None or elapsed_time is None or elapsed_time <= 0:
        return None
    return distance / elapsed_time


def activity_average_pace(activity: Activity) -> float | None:
    """Calculate average pace in seconds per meter from normalized fields."""
    distance = activity.distance_meters
    elapsed_time = activity.elapsed_time_seconds
    if distance is None or elapsed_time is None or distance <= 0:
        return None
    return elapsed_time / distance


def activity_elevation_gain(activity: Activity) -> float | None:
    """Return the recorded elevation gain in meters."""
    return activity.elevation_gain_meters


def activity_moving_fraction(activity: Activity) -> float | None:
    """Calculate the moving-time fraction without clamping the ratio."""
    moving_time = activity.moving_time_seconds
    elapsed_time = activity.elapsed_time_seconds
    if moving_time is None or elapsed_time is None or elapsed_time <= 0:
        return None
    return moving_time / elapsed_time


ACTIVITY_METRIC_IMPLEMENTATIONS: Mapping[str, Callable[[Activity], float | None]] = (
    MappingProxyType(
        {
            "activity.distance": activity_distance_meters,
            "activity.elapsed_time": activity_elapsed_time,
            "activity.moving_time": activity_moving_time,
            "activity.average_speed": activity_average_speed,
            "activity.average_pace": activity_average_pace,
            "activity.elevation_gain": activity_elevation_gain,
            "activity.moving_fraction": activity_moving_fraction,
        }
    )
)
