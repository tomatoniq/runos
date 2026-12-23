"""Side-effect-free aggregation functions for calculated metric values."""

from collections.abc import Iterable
from math import fsum


Numeric = int | float


def aggregate_sum(values: Iterable[Numeric | None]) -> float | None:
    """Sum usable values, ignoring missing values and returning None if empty."""
    usable = [value for value in values if value is not None]
    if not usable:
        return None
    return fsum(usable)


def aggregate_mean(values: Iterable[Numeric | None]) -> float | None:
    """Return the arithmetic mean of usable values, or None if empty."""
    usable = [value for value in values if value is not None]
    if not usable:
        return None
    return fsum(usable) / len(usable)


def aggregate_weighted_mean(
    entries: Iterable[tuple[Numeric | None, Numeric | None]],
) -> float | None:
    """Return the weighted mean of usable value/weight pairs, or None if empty."""
    usable = [
        (value, weight)
        for value, weight in entries
        if value is not None and weight is not None and weight > 0
    ]
    if not usable:
        return None
    weighted_total = fsum(value * weight for value, weight in usable)
    weight_total = fsum(weight for _, weight in usable)
    return weighted_total / weight_total
