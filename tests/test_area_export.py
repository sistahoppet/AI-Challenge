"""Exercise the area CLI on local GeoTIFF and GeoPackage inputs."""

import importlib.util
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

AVAILABLE = all(
    importlib.util.find_spec(name)
    for name in (
        "geopandas",
        "numpy",
        "pyogrio",
        "rasterio",
        "requests",
    )
)
ROOT = Path(__file__).resolve().parents[1]


@unittest.skipUnless(
    AVAILABLE, "install requirements-export.txt to exercise dataset exports"
)
class AreaExportTests(unittest.TestCase):
    def test_complete_export_on_local_inputs(self):
        import geopandas as gpd
        import numpy as np
        import rasterio
        from rasterio.transform import from_origin
        from shapely.geometry import Point, box

        from backend.area_export import dem_tiles

        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            bounds = (5.6, 50.56, 5.64, 50.60)
            transform = from_origin(5.6, 50.60, 0.01, 0.01)

            def raster(path, values):
                path.parent.mkdir(parents=True, exist_ok=True)
                with rasterio.open(
                    path,
                    "w",
                    driver="GTiff",
                    count=1,
                    crs="EPSG:4326",
                    width=4,
                    height=4,
                    transform=transform,
                    dtype="float32",
                ) as target:
                    target.write(np.array(values, dtype="float32"), 1)

            wet = np.eye(4)
            for period in (10, 100, 500):
                raster(
                    root / "cems-efas" / f"Europe_RP{period}_filled_depth.tif",
                    wet * (period / 10),
                )
            pop_name = "GHS_POP_E2020_GLOBE_R2023A_4326_30ss_V1_0"
            raster(root / "ghs_pop" / pop_name / f"{pop_name}.tif", np.full((4, 4), 12))
            tile = next(dem_tiles(bounds))
            raster(root / "dem" / tile / f"{tile}.tif", np.full((4, 4), 100))
            stem = "GHS_OBAT_GPKG_BEL_E2020_R2024A_V1_0"
            buildings = root / "obat_be" / stem / f"{stem}.gpkg"
            buildings.parent.mkdir(parents=True)
            gpd.GeoDataFrame(
                {"height": [5, 5, 5], "area": [40, 20, 20], "use": [1, 1, 2]},
                geometry=[
                    Point(5.601, 50.599),
                    Point(5.602, 50.598),
                    Point(5.603, 50.597),
                ],
                crs=4326,
            ).to_file(buildings)
            ems = root / "ems_be" / "sample_observedEventA.json"
            ems.parent.mkdir()
            gpd.GeoDataFrame(geometry=[box(5.6, 50.59, 5.61, 50.60)], crs=4326).to_file(
                ems, driver="GeoJSON"
            )
            out = root / "out"
            subprocess.run(
                [
                    sys.executable,
                    str(ROOT / "scripts/export_area.py"),
                    "--bbox",
                    *map(str, bounds),
                    "--working-data",
                    str(root),
                    "--dem-dir",
                    str(root / "dem"),
                    "--keep-km",
                    "0",
                    "--out",
                    str(out),
                ],
                capture_output=True,
                check=True,
            )
            summary = json.loads((out / "summary.json").read_text())
            self.assertEqual(summary["cells"], 4)
            self.assertEqual(summary["buildings"], 3)
            self.assertEqual(summary["residents_in_grid"], 12)
            self.assertEqual(summary["obs_polygons"], 1)
            self.assertEqual(summary["rp100"]["max_depth_m"], 10)
            weights = gpd.read_file(out / "buildings.geojson")["pop"].to_numpy()
            np.testing.assert_array_equal(weights, [8, 4, 0])
            self.assertTrue((gpd.read_file(out / "grid.geojson")["elev"] == 100).all())

    def test_counting_dry_buffer_and_grid_edge(self):
        import geopandas as gpd
        import numpy as np
        from rasterio.transform import from_origin
        from shapely.geometry import Point

        from backend.area_export import dry_buffer, point_cells

        wet = np.eye(4, dtype=bool)
        self.assertEqual(dry_buffer(wet, row_radius=1, column_radius=0).sum(), 10)
        buildings = gpd.GeoDataFrame(
            geometry=[Point(-0.001, 0.5), Point(0.5, 0.5)], crs=4326
        )
        rows, cols, valid = point_cells(buildings, from_origin(0, 1, 1, 1), (1, 1))
        np.testing.assert_array_equal(valid, [False, True])
        np.testing.assert_array_equal(rows, [-1, 0])
        np.testing.assert_array_equal(cols, [-1, 0])
