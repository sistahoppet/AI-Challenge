"""Exercise the weather export at its external provider boundary."""

import unittest

from backend.weather_export import rain_replay, river_replay


class WeatherExportTests(unittest.TestCase):
    def setUp(self):
        self.dates = [
            "2018-07-08",
            "2018-07-09",
            "2020-07-09",
            "2021-07-14",
            "2021-07-15",
        ]

    def test_single_point_and_multiple_points_use_the_same_series_format(self):
        first = {"daily": {"time": self.dates, "precipitation_sum": [0, 4, 8, 12, 16]}}
        second = {
            "daily": {"time": self.dates, "precipitation_sum": [0, None, 12, 16, 20]}
        }
        single = rain_replay(first)
        self.assertEqual(single["rainLevels"]["years"], 2)
        self.assertEqual(single["replayRain"][-1]["mm48"], 28)
        multi = rain_replay([first, second])
        self.assertEqual(
            multi["replayRain"][-1], {"t": "2021-07-15", "mm": 18, "mm48": 32}
        )
        second["daily"]["time"] = self.dates[:-1]
        with self.assertRaisesRegex(ValueError, "unaligned"):
            rain_replay([first, second])

    def test_river_replay_preserves_missing_flow_and_provider_gauge(self):
        result = river_replay(
            {
                "longitude": 6.99,
                "latitude": 50.52,
                "daily": {"time": self.dates, "river_discharge": [1, 2, 4, None, 12]},
            }
        )
        self.assertEqual(result["gaugeAt"], [6.99, 50.52])
        self.assertIsNone(result["replayQ"][0]["q"])
        self.assertEqual(result["levels"]["years"], 2)
