from typing import Any
from urllib.parse import quote

import requests


BASE_URL = "https://intervals.icu/api/v1"
DEFAULT_TIMEOUT = 15.0


class IntervalsAPIError(Exception):
    """Raised when Intervals.icu returns a non-successful HTTP response."""

    def __init__(self, status_code: int):
        self.status_code = status_code
        super().__init__(f"Intervals.icu request failed with HTTP {status_code}.")


class IntervalsClient:
    """Small, standalone client for the Intervals.icu REST API."""

    def __init__(self, api_key: str, timeout: float = DEFAULT_TIMEOUT):
        self._api_key = api_key
        self._timeout = timeout

    def _get(self, path: str, params: dict[str, str] | None = None) -> Any:
        response = requests.get(
            f"{BASE_URL}{path}",
            auth=("API_KEY", self._api_key),
            params=params,
            timeout=self._timeout,
        )
        if not response.ok:
            raise IntervalsAPIError(response.status_code)
        return response.json()

    def get_athlete(self, athlete_id: str) -> dict:
        result = self._get(f"/athlete/{quote(athlete_id, safe='')}")
        if not isinstance(result, dict):
            raise ValueError("Intervals.icu returned an invalid athlete response.")
        return result

    def get_activities(
        self,
        athlete_id: str,
        oldest: str | None = None,
        newest: str | None = None,
    ) -> list[dict]:
        params = {
            key: value
            for key, value in (("oldest", oldest), ("newest", newest))
            if value is not None
        }
        result = self._get(
            f"/athlete/{quote(athlete_id, safe='')}/activities",
            params=params or None,
        )
        if not isinstance(result, list) or any(not isinstance(item, dict) for item in result):
            raise ValueError("Intervals.icu returned an invalid activities response.")
        return result

    def get_activity_map(self, activity_id: str) -> dict:
        """Route data for one activity: ``bounds`` ([[min_lat, min_lng], [max_lat, max_lng]]) and ``latlngs``."""
        result = self._get(f"/activity/{quote(activity_id, safe='')}/map")
        if not isinstance(result, dict):
            raise ValueError("Intervals.icu returned an invalid map response.")
        return result

    def get_streams(self, activity_id: str, types: str) -> dict[str, list]:
        """Second-by-second recordings for one activity, by type (e.g. "time,velocity_smooth")."""
        result = self._get(f"/activity/{quote(activity_id, safe='')}/streams.json", {"types": types})
        if not isinstance(result, list):
            raise ValueError("Intervals.icu returned an invalid streams response.")
        found = {s["type"]: s for s in result if isinstance(s, dict) and "type" in s}
        streams = {kind: s.get("data") or [] for kind, s in found.items()}
        if "latlng" in found:  # latitudes and longitudes come apart
            streams["latlng"] = [list(p) for p in zip(streams["latlng"], found["latlng"].get("data2") or [])]
        return streams
