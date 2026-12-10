"""Build the explorer's grid, residential points and observed outline for one region."""

import json
import math
from dataclasses import dataclass
from pathlib import Path

import geopandas as gpd
import numpy as np
import pandas as pd
import pyogrio
import rasterio
import requests
from rasterio.warp import Resampling, reproject
from rasterio.windows import from_bounds
from shapely.geometry import box

COUNTRIES = {"be": "BEL", "de": "DEU", "nl": "NLD"}
RETURN_PERIODS = (10, 100, 500)
PUBLIC_WORKING_DATA = "/vsigs/datasets_challenge/working_data"
DEM_ENDPOINT = "/vsicurl/https://copernicus-dem-30m.s3.amazonaws.com"


@dataclass(frozen=True)
class AreaExport:
    """Define one WGS84 export window and its source and output locations."""

    bounds: tuple[float, float, float, float]
    output: Path
    country: str = "be"
    keep_km: float = 1.0
    working_data: str = PUBLIC_WORKING_DATA
    dem_root: str = DEM_ENDPOINT
    observed: str = "auto"

    def source(self, name: str) -> str:
        return f"{self.working_data.rstrip('/')}/{name}"


def raster_window(path, bounds):
    """Read the native grid without resampling and represent missing pixels as NaN."""
    with rasterio.open(path) as source:
        if source.crs != rasterio.crs.CRS.from_epsg(4326):
            raise ValueError("Area rasters must use EPSG:4326")
        window = from_bounds(*bounds, source.transform).round_offsets().round_lengths()
        band = source.read(1, window=window, boundless=True, masked=True).astype(float)
        return band.filled(np.nan), source.window_transform(window)


def read_depths(config):
    depths, grid_transform = {}, None
    for period in RETURN_PERIODS:
        path = config.source(f"cems-efas/Europe_RP{period}_filled_depth.tif")
        depth, transform = raster_window(path, config.bounds)
        if grid_transform is not None and (
            grid_transform != transform
            or depth.shape != depths[RETURN_PERIODS[0]].shape
        ):
            raise ValueError("Return-period rasters must align on the same EFAS grid")
        grid_transform = transform
        depth = depth.astype("float32")
        depths[period] = np.where(np.isfinite(depth) & (depth > 0), depth, 0)
    return depths, grid_transform


def dry_buffer(wet, row_radius, column_radius):
    """Use a summed area table to check each cell's rectangular neighbourhood."""
    ny, nx = wet.shape
    integral = np.pad(wet.cumsum(0).cumsum(1), ((1, 0), (1, 0)))
    rows, cols = np.arange(ny), np.arange(nx)
    r0, r1 = np.clip(rows - row_radius, 0, ny), np.clip(rows + row_radius + 1, 0, ny)
    c0, c1 = (
        np.clip(cols - column_radius, 0, nx),
        np.clip(cols + column_radius + 1, 0, nx),
    )
    return (
        integral[r1][:, c1]
        - integral[r0][:, c1]
        - integral[r1][:, c0]
        + integral[r0][:, c0]
    ) > 0


def point_cells(buildings, transform, shape):
    """Use floor so points just outside the west/north edge stay outside."""
    x = np.floor((buildings.geometry.x.to_numpy() - transform.c) / transform.a)
    y = np.floor((buildings.geometry.y.to_numpy() - transform.f) / transform.e)
    valid = (x >= 0) & (x < shape[1]) & (y >= 0) & (y < shape[0])
    rows = np.where(valid, y, -1).astype(int)
    cols = np.where(valid, x, -1).astype(int)
    return rows, cols, valid


def read_buildings(config, transform, shape):
    stem = f"GHS_OBAT_GPKG_{COUNTRIES[config.country]}_E2020_R2024A_V1_0"
    buildings = pyogrio.read_dataframe(
        config.source(f"obat_{config.country}/{stem}/{stem}.gpkg"), bbox=config.bounds
    ).to_crs(4326)
    rows, cols, valid = point_cells(buildings, transform, shape)
    return buildings.loc[valid].copy(), rows[valid], cols[valid]


def allocate_population(buildings, population, transform):
    """Distribute each GHS-POP cell over residential building volume in that cell."""
    rows, cols, inside = point_cells(buildings, transform, population.shape)
    volume = (
        buildings["area"].fillna(0).to_numpy()
        * buildings["height"].fillna(3).to_numpy()
    )
    keys = rows[inside] * population.shape[1] + cols[inside]
    weight = np.where(buildings["use"].to_numpy()[inside] == 1, volume[inside], 0.0)
    totals = pd.Series(weight).groupby(keys).transform("sum").to_numpy()
    shares = np.divide(
        weight, totals, out=np.zeros_like(weight, dtype=float), where=totals > 0
    )
    residents = np.zeros(len(buildings))
    residents[inside] = shares * population.ravel()[keys]
    return residents.round(2)


def dem_tiles(bounds):
    west, south, east, north = bounds
    for lat in range(math.floor(south), math.ceil(north)):
        for lon in range(math.floor(west), math.ceil(east)):
            lat_tag = "N" if lat >= 0 else "S"
            lon_tag = "E" if lon >= 0 else "W"
            yield f"Copernicus_DSM_COG_10_{lat_tag}{abs(lat):02d}_00_{lon_tag}{abs(lon):03d}_00_DEM"


def read_elevation(config, transform, shape):
    # The DEM describes the surface. The minimum helps suppress roofs and trees.
    elevation = np.full(shape, np.nan, dtype="float32")
    for tile in dem_tiles(config.bounds):
        projected = np.full(shape, np.nan, dtype="float32")
        with rasterio.open(f"{config.dem_root}/{tile}/{tile}.tif") as source:
            reproject(
                rasterio.band(source, 1),
                projected,
                src_transform=source.transform,
                src_crs=source.crs,
                dst_transform=transform,
                dst_crs="EPSG:4326",
                dst_nodata=np.nan,
                resampling=Resampling.min,
            )
        elevation = np.where(np.isnan(elevation), projected, elevation)
    return elevation


def observed_files(config):
    if config.observed != "auto":
        return [config.observed]
    prefix = f"ems_{config.country}/"
    if config.working_data != PUBLIC_WORKING_DATA:
        directory = Path(config.working_data)
        return [
            path.relative_to(directory).as_posix()
            for path in sorted((directory / prefix).rglob("*observedEventA*.json"))
        ]
    token = ""
    names = []
    with requests.Session() as session:
        while True:
            response = session.get(
                "https://storage.googleapis.com/storage/v1/b/datasets_challenge/o",
                params={
                    "prefix": f"working_data/{prefix}",
                    "fields": "items(name),nextPageToken",
                    "maxResults": 1000,
                    **({"pageToken": token} if token else {}),
                },
                timeout=60,
            )
            response.raise_for_status()
            page = response.json()
            names.extend(
                item["name"].removeprefix("working_data/")
                for item in page.get("items", [])
                if "observedEventA" in item["name"] and item["name"].endswith(".json")
            )
            token = page.get("nextPageToken")
            if not token:
                return names


def read_observed(config):
    clip = box(*config.bounds)
    parts = []
    for name in observed_files(config):
        layer = gpd.read_file(config.source(name)).to_crs(4326)
        overlaps = layer.loc[layer.intersects(clip), ["geometry"]]
        if len(overlaps):
            parts.append(overlaps.assign(product=name.split("/")[0]))
    if not parts:
        return gpd.GeoDataFrame(geometry=[], crs=4326)
    clipped = gpd.clip(pd.concat(parts, ignore_index=True), clip).explode(
        index_parts=False
    )
    return clipped[clipped.geom_type == "Polygon"]


def export_area(config):
    """Prepare one study and write its GeoJSON layers and summary.

    EFAS defines the native grid. Building and population assignments use
    that grid before the dry-cell buffer filters the exported features.
    Return the same summary recorded in summary.json.
    """
    depths, transform = read_depths(config)
    wet = np.any([depth > 0 for depth in depths.values()], axis=0)
    if not wet.any():
        raise ValueError("The study area contains no flooded EFAS grid cells")
    latitude = (config.bounds[1] + config.bounds[3]) / 2
    width = transform.a * 111320 * math.cos(math.radians(latitude))
    height = -transform.e * 110540
    keep = dry_buffer(
        wet, int(config.keep_km * 1000 / height), int(config.keep_km * 1000 / width)
    )
    buildings, br, bc = read_buildings(config, transform, wet.shape)
    raw_pop, pop_transform = raster_window(
        config.source(
            "ghs_pop/GHS_POP_E2020_GLOBE_R2023A_4326_30ss_V1_0/GHS_POP_E2020_GLOBE_R2023A_4326_30ss_V1_0.tif"
        ),
        config.bounds,
    )
    population = np.where(np.isfinite(raw_pop) & (raw_pop > 0), raw_pop, 0)
    buildings["pop"] = allocate_population(buildings, population, pop_transform)
    cell_population = np.zeros(wet.shape)
    np.add.at(cell_population, (br, bc), buildings["pop"].to_numpy())
    elevation = read_elevation(config, transform, wet.shape)
    observed = read_observed(config)
    rows, cols = np.nonzero(keep)
    grid = gpd.GeoDataFrame(
        {
            **{
                f"depth_rp{period}": depth[rows, cols].round(2)
                for period, depth in depths.items()
            },
            "pop": cell_population[rows, cols].round(1),
            "elev": elevation[rows, cols].round(1),
        },
        geometry=[
            box(*transform * (col, row + 1), *transform * (col + 1, row))
            for row, col in zip(rows, cols)
        ],
        crs=4326,
    )
    kept_buildings = keep[br, bc]
    points = buildings.loc[
        kept_buildings, ["height", "use", "area", "pop", "geometry"]
    ].copy()
    points["height"] = points["height"].fillna(3).round(1)
    points["area"] = points["area"].round(0)
    summary = {
        "bbox": list(config.bounds),
        "cells": int(keep.sum()),
        "cell_m": [round(width), round(height)],
        "buildings": int(kept_buildings.sum()),
        "residents_in_grid": round(float(cell_population[keep].sum())),
        **{
            f"rp{period}": {
                "flooded_cells": int((depth > 0).sum()),
                "residents_in_water": round(float(cell_population[depth > 0].sum())),
                "buildings_in_water": int((depth[br, bc][kept_buildings] > 0).sum()),
                "max_depth_m": round(float(depth.max()), 2),
            }
            for period, depth in depths.items()
        },
        "obs_polygons": len(observed),
    }
    config.output.mkdir(parents=True, exist_ok=True)
    for name, layer in (
        ("grid", grid),
        ("buildings", points),
        ("observed_2021", observed),
    ):
        layer.to_file(
            config.output / f"{name}.geojson", driver="GeoJSON", COORDINATE_PRECISION=6
        )
    (config.output / "summary.json").write_text(
        json.dumps(summary, indent=1), encoding="utf-8"
    )
    return summary
