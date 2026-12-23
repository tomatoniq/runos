import unittest
from datetime import date

from app.wrapped.resync import count_changes, deletion_candidates, month_windows


class MonthWindowTests(unittest.TestCase):
    def test_windows_cover_range_by_calendar_month(self):
        windows = month_windows(date(2025, 12, 30), date(2026, 2, 10))
        self.assertEqual(
            windows,
            [
                (date(2025, 12, 1), date(2025, 12, 31)),
                (date(2026, 1, 1), date(2026, 1, 31)),
                (date(2026, 2, 1), date(2026, 2, 10)),
            ],
        )


class DeletionTests(unittest.TestCase):
    oldest, newest = date(2026, 1, 1), date(2026, 3, 31)

    def test_deletes_only_what_intervals_no_longer_has(self):
        local = [(1, "i1", "2026-01-05"), (2, "i2", "2026-01-06"), (3, "i3", "2026-02-01")]
        doomed = deletion_candidates(local, {"i1", "i3"}, {"2026-01": 1, "2026-02": 1}, self.oldest, self.newest)
        self.assertEqual(doomed, [2])

    def test_month_with_nothing_returned_is_left_alone(self):
        local = [(1, "i1", "2026-02-05"), (2, "i2", "2026-02-06")]
        self.assertEqual(deletion_candidates(local, set(), {}, self.oldest, self.newest), [])

    def test_outside_synced_range_is_left_alone(self):
        local = [(1, "old", "2025-06-01")]
        self.assertEqual(deletion_candidates(local, {"x"}, {"2025-06": 3}, self.oldest, self.newest), [])

    def test_activity_returned_in_neighbouring_window_is_kept(self):
        # Local date says Jan 31, Intervals returned it in the February window: still kept.
        local = [(1, "edge", "2026-01-31")]
        self.assertEqual(deletion_candidates(local, {"edge"}, {"2026-02": 1}, self.oldest, self.newest), [])


class ChangeCountTests(unittest.TestCase):
    def test_counts_edits_and_renames_separately(self):
        before = {"a": ("Kyiv Running", "Run", 10000, 1, 1, False, None), "b": ("Run", "Run", 5000, 1, 1, False, None), "c": ("X", "Run", 1, 1, 1, False, None)}
        after = {"a": ("2026 Kyiv Desiatka", "Run", 10000, 1, 1, True, None), "b": ("Run", "Run", 5000, 1, 1, True, None), "c": ("X", "Run", 1, 1, 1, False, None)}
        self.assertEqual(count_changes(before, after), (2, 1))

    def test_new_activities_are_not_counted_as_changes(self):
        self.assertEqual(count_changes({}, {"new": ("Run",)}), (0, 0))
