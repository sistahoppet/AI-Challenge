"""Export one study area from EFAS, GHS, Copernicus DEM and EMS sources."""

import argparse
import json
import math
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if __package__ in (None, ""):
    sys.path.insert(0, str(ROOT))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--bbox",
        nargs=4,
        type=float,
        default=[5.60, 50.55, 5.96, 50.64],
        metavar=("W", "S", "E", "N"),
    )
    parser.add_argument(
        "--keep-km",
        type=float,
        default=1.0,
        help="buffer dry cells around flooded cells",
    )
    parser.add_argument(
        "--country", "--ems-country", default="be", choices=["be", "de", "nl"]
    )
    parser.add_argument(
        "--ems", default="auto", help="auto, or an EMS file relative to working data"
    )
    parser.add_argument("--out", type=Path, default=ROOT / "data")
    parser.add_argument("--working-data", help="local mirror of challenge working_data")
    parser.add_argument("--dem-dir", help="local directory of Copernicus DEM tiles")
    args = parser.parse_args()
    w, s, e, n = args.bbox
    if not (-180 <= w < e <= 180 and -90 < s < n < 90):
        parser.error("--bbox requires an ordered WGS84 bounding box")
    if not math.isfinite(args.keep_km) or args.keep_km < 0:
        parser.error("--keep-km must be a non-negative distance")

    if not args.working_data:
        # Rasterio and Pyogrio may use separate GDAL libraries. Both need unsigned reads.
        os.environ["GS_NO_SIGN_REQUEST"] = "YES"

    from backend.area_export import AreaExport, export_area

    sources = {}
    if args.working_data:
        sources["working_data"] = Path(args.working_data).resolve().as_posix()
    if args.dem_dir:
        sources["dem_root"] = Path(args.dem_dir).resolve().as_posix()
    config = AreaExport(
        tuple(args.bbox),
        args.out,
        args.country,
        args.keep_km,
        observed=args.ems,
        **sources,
    )
    summary = export_area(config)
    print(json.dumps(summary, indent=1))


if __name__ == "__main__":
    main()
