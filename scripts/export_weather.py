"""Write weather.json using Open-Meteo ERA5 rain and, when available, river flow."""

import argparse
import json
import sys
from pathlib import Path
from urllib.error import URLError

ROOT = Path(__file__).resolve().parents[1]
if __package__ in (None, ""):
    sys.path.insert(0, str(ROOT))

from backend.weather_export import (
    GAUGE,
    RAIN_POINTS,
    rain_replay,
    request_rain,
    request_river,
    river_replay,
)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--pts", nargs="+", type=float, help="lon lat pairs (default: Vesdre)"
    )
    parser.add_argument(
        "--gauge",
        nargs=2,
        type=float,
        default=GAUGE,
        help="river lon lat (default: Pepinster)",
    )
    parser.add_argument("--out", type=Path, default=ROOT / "data")
    args = parser.parse_args()
    if args.pts and len(args.pts) % 2:
        parser.error("--pts requires one or more complete longitude latitude pairs")
    points = list(zip(args.pts[::2], args.pts[1::2])) if args.pts else RAIN_POINTS
    if any(
        not (abs(lon) <= 180 and abs(lat) <= 90) for lon, lat in [*points, args.gauge]
    ):
        parser.error("coordinates must be WGS84 longitude latitude")
    try:
        data = rain_replay(request_rain(points))
    except (OSError, URLError, ValueError, TypeError, KeyError) as error:
        parser.exit(1, f"Rain export failed ({type(error).__name__})\n")
    try:
        data.update(river_replay(request_river(args.gauge)))
    except (OSError, URLError, ValueError, TypeError, KeyError) as error:
        print(
            f"River flow unavailable ({type(error).__name__}). Writing a rain-only replay."
        )
    args.out.mkdir(parents=True, exist_ok=True)
    (args.out / "weather.json").write_text(json.dumps(data), encoding="utf-8")
    print(
        json.dumps(
            {key: data[key] for key in ("rainLevels", "levels") if key in data},
            indent=1,
        )
    )


if __name__ == "__main__":
    main()
