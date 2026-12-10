# Study data and import formats

The [local server](../README.md#run-locally) loads the selected area's files. The root `data/` directory is the Vesdre. The Ahr is in `data/cities/ahr/`. Add studies under `data/cities/<id>/` and register them in [the area index](../data/cities/index.json). Use WGS84 (EPSG:4326) longitude, latitude order for all GeoJSON coordinates and CSV positions.

Only `grid.geojson` is required. Use one polygon per regular grid cell and at least one depth field such as `depth_rp100`. The suffix is a positive whole number of years, and the value is depth in metres. The importer detects return periods across the entire grid and uses zero where a cell omits a depth for an available period. Clip unusually large extents before importing because the water renderer allocates a rectangular raster over the study.

The standalone **Load team data** dialog accepts the grid and optional building and observed-flood GeoJSON files. The served edition loads the additional layers listed below. Footprint files take precedence over building points.

| File | Producer | Contract |
|---|---|---|
| `grid.geojson` | [Area exporter](../scripts/export_area.py) | Polygons with `depth_rp<N>` in metres, optional `pop` residents, and optional `elev` in metres |
| `buildings.geojson` | [Area exporter](../scripts/export_area.py) | Points with `height` in metres, GHS-OBAT `use`, `area` in m², and assigned residents in `pop` |
| `buildings_fp.geojson` | [Footprint exporter](../scripts/export_footprints.py) | The same attributes on building polygons, with optional OSM site `kind` |
| `observed_2021.geojson` | [Area exporter](../scripts/export_area.py) | Copernicus EMS flooded polygons for the satellite comparison. Use this layer to compare model results within the coverage of the available mapping. |
| `places.geojson` | [Tile exporter](../scripts/export_tiles.py) or [Overpass exporter](../scripts/export_osm.py) | Points with `kind`, `group`, `name`, and optional `area_m2` and `height_m` |
| `roads.geojson` | [Tile exporter](../scripts/export_tiles.py) or [Overpass exporter](../scripts/export_osm.py) | Lines with road class `cls` and flags for `car`, `foot` and `bridge` |
| `rivers.geojson` | [Waterway exporter](../scripts/export_rivers.py) | Lines with `class` and optional `name`. The riverbank rule falls back to channel cells when this layer is missing. |
| `towns.geojson` and `municipalities.geojson` | [Town exporter](../scripts/export_towns.py) and [boundary exporter](../scripts/export_municipalities.py) | Place points with `name` and `class`, and municipal polygons with `name` |
| `weather.json` | [Weather exporter](../scripts/export_weather.py) | Archived daily and 48-hour rain, Gumbel levels, and optional river discharge |
| `summary.json` | [Area exporter](../scripts/export_area.py) | Original export totals used for cross-checks and report headlines where available |
| `params.json` | Team registry | Root-level values with `value`, `unit`, `status`, `source` and `note`. Mark values as `sourced`, `assumption` or `placeholder`. The Data tab displays the registry. |
| `q2_measures.json` | Team research | Measure records with `area`, `measure`, `type`, `date`, `source`, `url`, `verified` and optional coordinates. The verification flag records source classification. [Research sources](../SOURCES.md) |

Use published inputs and attribute them in the registry or source notes. Put scenario assumptions in the parameter registry so the data layers retain their provenance.

## Weather locations

Registry entries can specify `gauge`, `gaugeAt` and `rainPoints`. The gauge and rain points use longitude, latitude arrays. The Vesdre uses its configured rain points. In other areas, the live provider uses the selected study's grid corners until catchment points are supplied. Treat that average as sampling the mapped area. The historical `weather.json` comes from each area's own export.

## Local operational CSVs

These optional files stay in the local checkout. The Python server serves them only with `--bind 127.0.0.1 --local-inputs`.

- **`shelter_capacity.csv`** uses `name, lon, lat, capacity, source`. The nearest match within 75 m, or a name match within 300 m, supplies a published capacity in place of the floor-area estimate.
- **`prm.csv`** uses `name, lon, lat, residents_65plus, residents_80plus, source`. Ingestion retains valid rows in the dataset. Automated evacuation priority uses modeled conditions.

The repository ships neither operational CSV. Use approved local data for these inputs and keep credentials outside the study directories.
