"""Create the browser's July 2021 replay from daily Open-Meteo series."""

import json
import math
import statistics
from urllib.parse import urlencode
from urllib.request import urlopen

HISTORY = {"start_date": "1984-01-01", "end_date": "2021-12-31"}
REPLAY = ("2021-07-08", "2021-07-24")
RETURN_PERIODS = (10, 100, 500)
RAIN_POINTS = [(6.05, 50.52), (5.95, 50.60), (5.86, 50.59), (5.80, 50.57)]
GAUGE = (5.807, 50.567)


def client(url, **params):
    with urlopen(f"{url}?{urlencode({**HISTORY, **params})}", timeout=120) as response:
        payload = json.load(response)
    if isinstance(payload, dict) and payload.get("error"):
        raise ValueError(payload.get("reason", "Open-Meteo rejected the request"))
    return payload


def daily_series(payload, field):
    """Return one date axis and a matching daily series per sampling point."""
    points = payload if isinstance(payload, list) else [payload]
    series = [point["daily"] for point in points]
    dates = series[0]["time"] if series else []
    if not dates or any(
        row["time"] != dates or len(row[field]) != len(dates) for row in series
    ):
        raise ValueError("Incomplete or unaligned daily weather series")
    return dates, [row[field] for row in series]


def levels(series):
    """Fit Gumbel levels on calendar-year maxima through 2020."""
    maxima = {}
    for day, value in series.items():
        if value is not None and day[:4] < "2021":
            year = day[:4]
            maxima[year] = max(maxima.get(year, 0), value)
    annual = list(maxima.values())
    if len(annual) < 2:
        raise ValueError("At least two years of weather history are required")
    scale = statistics.stdev(annual) * math.sqrt(6) / math.pi
    location = statistics.mean(annual) - 0.5772 * scale
    return {
        "q": {
            period: round(location - scale * math.log(-math.log(1 - 1 / period)), 1)
            for period in RETURN_PERIODS
        },
        "years": len(annual),
        "maxSeen": max(annual),
    }


def rain_replay(payload):
    """Build the panel replay and fit thresholds on its historical 48-hour rain."""
    field = "precipitation_sum"
    dates, per_point = daily_series(payload, field)
    rain = [
        sum(value or 0 for value in day) / len(per_point) for day in zip(*per_point)
    ]
    rain_48h = {dates[i]: rain[i] + rain[i - 1] for i in range(1, len(dates))}
    return {
        "rainLevels": levels(rain_48h),
        "replayRain": [
            {
                "t": day,
                "mm": round(rain[i], 1),
                "mm48": round(rain_48h.get(day, rain[i]), 1),
            }
            for i, day in enumerate(dates)
            if REPLAY[0] <= day <= REPLAY[1]
        ],
    }


def river_replay(payload):
    dates, (discharges,) = daily_series(payload, "river_discharge")
    flow = dict(zip(dates, discharges))
    return {
        "levels": levels(flow),
        "gaugeAt": [payload["longitude"], payload["latitude"]],
        "replayQ": [
            {"t": day, "q": flow[day]}
            for day in sorted(flow)
            if REPLAY[0] <= day <= REPLAY[1]
        ],
    }


def request_rain(points):
    return client(
        "https://archive-api.open-meteo.com/v1/archive",
        latitude=",".join(str(point[1]) for point in points),
        longitude=",".join(str(point[0]) for point in points),
        daily="precipitation_sum",
        timezone="Europe/Brussels",
    )


def request_river(gauge):
    return client(
        "https://flood-api.open-meteo.com/v1/flood",
        latitude=gauge[1],
        longitude=gauge[0],
        daily="river_discharge",
    )
