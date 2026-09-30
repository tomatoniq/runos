import unittest
from unittest.mock import Mock, patch

import requests

from app.intervals.client import (
    BASE_URL,
    DEFAULT_TIMEOUT,
    IntervalsAPIError,
    IntervalsClient,
)


class IntervalsClientTests(unittest.TestCase):
    @patch("app.intervals.client.requests.get")
    def test_get_athlete_uses_basic_api_key_auth_and_timeout(self, get):
        get.return_value = Mock(ok=True, json=lambda: {"id": "i123"})
        client = IntervalsClient("test-api-key")

        result = client.get_athlete("i123")

        self.assertEqual(result, {"id": "i123"})
        get.assert_called_once_with(
            f"{BASE_URL}/athlete/i123",
            auth=("API_KEY", "test-api-key"),
            params=None,
            timeout=DEFAULT_TIMEOUT,
        )

    @patch("app.intervals.client.requests.get")
    def test_get_athlete_quotes_unsafe_path_characters(self, get):
        get.return_value = Mock(ok=True, json=lambda: {"id": "i/123?admin=true#section"})

        IntervalsClient("test-api-key").get_athlete("i/123?admin=true#section")

        self.assertEqual(
            get.call_args.args[0],
            f"{BASE_URL}/athlete/i%2F123%3Fadmin%3Dtrue%23section",
        )

    @patch("app.intervals.client.requests.get")
    def test_get_activities_passes_date_filters(self, get):
        get.return_value = Mock(ok=True, json=lambda: [{"id": "a1"}])
        client = IntervalsClient("test-api-key")

        result = client.get_activities("i123", oldest="2026-01-01", newest="2026-01-31")

        self.assertEqual(result, [{"id": "a1"}])
        self.assertEqual(get.call_args.kwargs["params"], {
            "oldest": "2026-01-01",
            "newest": "2026-01-31",
        })

    @patch("app.intervals.client.requests.get")
    def test_non_success_response_raises_dedicated_error_without_credentials(self, get):
        get.return_value = Mock(ok=False, status_code=401)
        api_key = "private-test-api-key"

        with self.assertRaises(IntervalsAPIError) as caught:
            IntervalsClient(api_key).get_athlete("i123")

        self.assertEqual(caught.exception.status_code, 401)
        self.assertNotIn(api_key, str(caught.exception))

    @patch("app.intervals.client.requests.get")
    def test_network_errors_propagate_without_wrapping_credentials(self, get):
        get.side_effect = requests.Timeout("request timed out")
        with self.assertRaises(requests.Timeout):
            IntervalsClient("test-api-key").get_athlete("i123")
