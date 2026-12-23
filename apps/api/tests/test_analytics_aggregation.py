import unittest

from app.analytics.aggregation import (
    aggregate_mean,
    aggregate_sum,
    aggregate_weighted_mean,
)


class AggregationFunctionTests(unittest.TestCase):
    def test_sum_normal_values(self):
        self.assertEqual(aggregate_sum([1, 2.5, 3]), 6.5)

    def test_sum_ignores_none_values(self):
        self.assertEqual(aggregate_sum([1, None, 3]), 4.0)

    def test_sum_returns_none_when_all_values_are_none_or_empty(self):
        self.assertIsNone(aggregate_sum([None, None]))
        self.assertIsNone(aggregate_sum([]))

    def test_mean_normal_values(self):
        self.assertEqual(aggregate_mean([1, 2, 3]), 2.0)

    def test_mean_ignores_none_values(self):
        self.assertEqual(aggregate_mean([1, None, 3]), 2.0)

    def test_mean_returns_none_when_all_values_are_none_or_empty(self):
        self.assertIsNone(aggregate_mean([None, None]))
        self.assertIsNone(aggregate_mean([]))

    def test_weighted_mean_normal_values(self):
        self.assertEqual(aggregate_weighted_mean([(10, 1), (20, 3)]), 17.5)

    def test_weighted_mean_ignores_none_metric_values(self):
        self.assertEqual(aggregate_weighted_mean([(10, 1), (None, 20)]), 10.0)

    def test_weighted_mean_ignores_none_weights(self):
        self.assertEqual(aggregate_weighted_mean([(10, 1), (100, None)]), 10.0)

    def test_weighted_mean_ignores_zero_and_negative_weights(self):
        self.assertEqual(
            aggregate_weighted_mean([(10, 2), (100, 0), (200, -1)]),
            10.0,
        )

    def test_weighted_mean_returns_none_when_all_entries_unusable_or_empty(self):
        self.assertIsNone(
            aggregate_weighted_mean([(None, 1), (1, None), (2, 0), (3, -1)])
        )
        self.assertIsNone(aggregate_weighted_mean([]))


if __name__ == "__main__":
    unittest.main()
