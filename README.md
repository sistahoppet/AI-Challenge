# Flood Scenario Explorer

A browser-based planning tool for Anna, a cross-border crisis coordinator. Explore mapped flood scenarios for the Vesdre valley in Belgium and the Ahr valley in Germany, simulate evacuation and shelter use, and export a printable report or run data.

European AI Challenge 2026 team project.

## Run locally

From the repository root, use Python 3.12 to start the static server. Both shipped study areas are available without installing JavaScript dependencies.

```sh
python scripts/serve.py --bind 127.0.0.1 --port 8000
```

Open [the explorer](http://127.0.0.1:8000). If your interpreter is named `python3`, use that name in the commands below. The server defaults to loopback, serves known public dataset filenames and compresses the large GeoJSON layers. Its `--help` command lists port, binding and source directory options.

For standalone use, double-click [the committed HTML](dist/flood-scenario-explorer.html) or open `index.html` from disk. It opens the synthetic demo. Choose **Load team data** to import a local grid and optional building and observed-flood layers. The standalone build contains the application JavaScript and CSS. MapLibre and web fonts load from public CDNs. Live features depend on their providers, and study datasets stay in separate files.

To rebuild the standalone HTML after changing browser source, install the pinned development dependencies with Node.js 22.13 or later and npm.

```sh
npm ci --ignore-scripts
python build.py
```

Use a checkout outside OneDrive for dependency installation to keep generated dependency files out of cloud sync.

## Use the explorer

1. Open **Guided demo** for a walkthrough or **Explain** for help with map symbols, counters and controls.
2. Select a study and flood size, then set the warning, evacuation, shelter and rescue assumptions. Use **Play** or the timeline to see how those assumptions affect the run.
3. Select a shelter to see its service area. Double-click at two locations to compare a route with the displayed water.
4. Use **Best actions** to compare the available strategy combinations. Open **Report** for the print-ready results or **Data files** for machine-readable exports.

The area menu also focuses on towns within the current study. The simulation continues to cover the full loaded extent. Press **H** or use **Hide UI** to focus on the map.

## Configure data and services

| Setting | Where to configure it |
|---|---|
| Local study datasets | Add the area under `data/cities/<id>/` and register it in [the area index](data/cities/index.json). Use `?area=cities/<id>` to open it directly. The root `data/` directory is the Vesdre. The loader prefers building footprints and falls back to points. |
| Team API study | Choose an area returned by the team API or open `?aoi=<code>`. The app gets the area envelope from the flood run, then requests grid cells and facilities for that envelope. It labels a partial area when it has to use a smaller box. |
| Model defaults | Edit [data/params.json](data/params.json) for the served app. The standalone fallback is [the parameter registry](js/config/parameter-registry.js). Keep the value, unit, source and assumption status together. |
| Gauge and rain sampling | Use `gauge`, `gaugeAt` and optional `rainPoints` in the area registry. The selected area's own grid corners serve as the live sampling fallback when approved catchment points are unavailable. |
| Service addresses | Set the flood and policy base URLs in **Live model**, or use `?api=…&policy=…` with URL-encoded base URLs. See [the public defaults](js/config/services.js). Use HTTPS for remote services. |
| Policy provider credentials | Enter credentials in the Live model panel. The remember option keeps a key in browser storage for its exact policy base URL. Otherwise the key is stored for the tab session. Keep credentials out of URLs, repository files, test fixtures and exported reports. |
| Operational input CSVs | To load approved local capacity or mobility input files, keep `--bind 127.0.0.1` and add `--local-inputs`. See [the data contract](docs/data-formats.md) for filenames, columns and how the app uses them. |

The Live model tab can run flood, evacuation, timeline and area checks, then submit their results for policy advice. The separate team service repos describe those backends. [Flood service](https://github.com/nasrlol/eu-ai-challange) · [Policy advisor](https://github.com/nasrlol/flood-policy-advisor)

## Architecture

The browser uses ES modules, MapLibre GL JS, SVG and Canvas. Python supplies the static HTTP server, data exporters and build entry point. The build compiles the browser entry's import graph into one script and inlines the CSS for file launch.

```text
index.html             Page markup and one browser entry
js/
  app/                 Startup, session state and feature controls
  config/              Parameter defaults, depth settings and service configuration
  data/                Area acquisition, input validation and demo data
  simulation/          Hydrology, exposure, forecast math, routing and evacuation
  map/                 MapLibre layers, water imagery, camera and overlays
  services/            Request, weather, flood, policy and polling clients
  reports/             Charts, printable reports and tabular exports
  shared/              Geometry, CSV, storage and formatting
  ui/                  DOM access and notifications
backend/               Static HTTP and export pipeline implementation
scripts/               Serve, build, verification and data export commands
data/                  Shipped study files and their configuration
tests/                 Numerical, service, HTTP and browser regressions
dist/                  Committed standalone build
```

[The browser entry](js/app/entry.js) binds feature controls before startup selects a dataset. Acquisition and [ingestion](js/data/ingest.js) are separate so a failed import leaves the active simulation usable. Ingestion attaches buildings to cells and computes building counts once. The [application lifecycle](js/app/main.js) resets derived plans, map layers and exposure totals when publishing a dataset. Weather and forecast requests belong to the selected study, so rebuilding a scenario in that same study can retain them.

The renderer and simulation share [flood timing](js/simulation/flood-timing.js) and [depth bands](js/config/depth.js). Report capture temporarily changes the map view, restores it after capture, and publishes into a sandboxed in-app frame. See [methods and limits](REPORT_METHODS_AND_LIMITS.md) for domain assumptions.

## Engineering changes

- Browser code is organized by responsibility. Feature controllers wire the controls and map to independent simulation, data, and service modules.
- The standalone edition and the served edition share one browser entry and one module graph. The Python server, build command and export tools have separate entry points.
- Area import and service requests validate input at their boundaries. Saved policy credentials are scoped to one configured service, and optional operational files can be served only on loopback.
- Automated checks cover numerical results, service failure handling, asset delivery and browser workflows. CI verifies the committed standalone build against its source.

## Extend the project

| Change | Start with | Verify with |
|---|---|---|
| A dataset or new input field | [Data contract](docs/data-formats.md), [area reader](js/data/area-files.js), [normalization](js/data/ingest.js) | Import tests and an existing registered area |
| Flood timing, depth or exposure | [Flood timing](js/simulation/flood-timing.js), [depth settings](js/config/depth.js), [exposure](js/simulation/exposure.js) | Model regressions for both areas and the demo |
| Shelter eligibility or drill behavior | [Shelter ranking](js/simulation/shelter-candidates.js), [drill model](js/simulation/drill-model.js), [timeline counts](js/simulation/drill-timeline.js) | Numerical and browser evacuation checks |
| Controls and map presentation | [Application entry](js/app/entry.js), [drill controls](js/app/drill-controls.js), [map annotations](js/map/annotations.js), [stylesheet](css/style.css) | Browser flows and a narrow viewport |
| Weather, forecast or team API | [Weather location](js/data/weather-location.js), [forecast workflow](js/services/forecast.js), [policy client](js/services/policy-client.js), [job polling](js/services/jobs.js) | Controlled provider and credential-scope fixtures |
| Reporting, HTTP or Python exports | [Report](js/reports/report.js), [HTTP server](backend/http_server.py), [area export](backend/area_export.py) | Print view, HTTP tests or the synthetic area export |

Put a new calculation in `js/simulation/`, add named imports from its callers, and keep DOM work in the appropriate feature controller. If a new control needs startup wiring, bind it in `js/app/entry.js`. Document input shape, units, ownership and fallback behavior where they affect the caller. Add a regression for the changed behavior and rebuild the standalone file when editing browser code or styles.

## Develop and test

With the Node.js and Python versions above, run these from the root of the checkout.

```sh
npm ci --ignore-scripts
npm test
npm run lint
npm run typecheck
npm run format:check
python build.py
python scripts/ci_check.py
python -m unittest discover -s tests -p "test_*.py"
```

`npm test` runs the numerical and service checks, including regression fingerprints from the original application. The tests calculate results from the existing study files at runtime and compare SHA-256 fingerprints. The Python suite checks the committed bundle, HTTP asset delivery and export contracts. Install `requirements-export.txt` to include the synthetic geospatial export tests. Use `npm run format` to format JavaScript, and install Ruff with `python -m pip install ruff==0.14.6` for the shared Python lint and format rules.

```sh
ruff check build.py backend scripts tests
ruff format --check build.py backend scripts tests
npx --no-install playwright install chromium firefox webkit
npm run test:browser
```

The browser suite uses intercepted service responses. It exercises Vesdre, Ahr, standalone import and direct-file launch. Set `EXPLORER_BROWSER` to `firefox` or `webkit` to run another engine. For example, use `EXPLORER_BROWSER=firefox npm run test:browser` in a POSIX shell, or set `$env:EXPLORER_BROWSER = 'firefox'` before running the npm command in PowerShell. `PYTHON` and `CHROME_PATH` override the test executables. Set `EXPLORER_SCREENSHOTS` to an existing directory to save captures. GitHub Actions runs Firefox and WebKit with `EXPLORER_HEADED=1` under Xvfb so the maps have a WebGL context on the Linux runner.

CI also checks every shipped asset and fails if the standalone bundle is stale. The release workflow advances `live` after a verified push to `main`. See [the workflow](.github/workflows/ci.yml) and [deployment files](deploy/) for release and verification details. The pull timer updates the checked-out assets. Coordinate a serving-process restart when Python backend code changes.

## Regenerate study data

Install the export dependencies with `python -m pip install -r requirements-export.txt`. Run an exporter with `--help` for its study-area options. Write new layers to a scratch directory with `--out`, review the summary and sample geometries, then update the study files. The area exporter accepts `--working-data` and `--dem-dir` to read from a local mirror. The weather exporter uses Python's standard library.

| Command | Output and source |
|---|---|
| `scripts/export_area.py` | Grid, building points, observed outline and summary from EFAS, GHS, Copernicus DEM and EMS |
| `scripts/export_tiles.py` | Places and roads from OpenFreeMap |
| `scripts/export_footprints.py` | Building footprints from OpenStreetMap tiles with GHS attributes |
| `scripts/export_towns.py` and `scripts/export_rivers.py` | Town names and waterways from OpenStreetMap tiles |
| `scripts/export_municipalities.py` | Municipal boundaries from local OSM extracts |
| `scripts/export_osm.py` | Places and roads from Overpass |
| `scripts/export_weather.py` | Historical rain replay and, where available, river discharge from Open-Meteo |

In Colab, use a project checkout, install the same requirements and run the export commands from its root.

## Data credits

The challenge datasets are free to use with credit (Annex 2 of the challenge). The files in `data/` are extracts made from them.

- **Copernicus Emergency Management Service, Rapid Mapping** (© European Union): activations EMSR517 (Germany), EMSR518 (Belgium), EMSR520 (Netherlands), July 2021. https://mapping.emergency.copernicus.eu/
- **EFAS river flood hazard maps for Europe**, European Commission, Joint Research Centre (JRC). https://data.jrc.ec.europa.eu/collection/id-0054
- **GHS-OBAT R2024A** buildings, European Commission, JRC. https://data.jrc.ec.europa.eu/dataset/f41a22f1-5741-4c41-86eb-6384654f6927
- **GHS-POP R2023A** population, European Commission, JRC. https://data.jrc.ec.europa.eu/dataset/2ff68a52-5b5b-4a22-8f40-c41da8332cfe

Other public sources:

- **OpenStreetMap** © OpenStreetMap contributors, under the Open Database License (ODbL 1.0): roads, places, building outlines and town names, read from OpenFreeMap tiles. The OSM-derived files (`roads`, `places`, `buildings_fp`, `towns`) stay under the ODbL. https://www.openstreetmap.org/copyright
- **Copernicus DEM GLO-30** (ground height): © DLR e.V. 2010–2014 and © Airbus Defence and Space GmbH 2014–2018, provided under COPERNICUS by the European Union and ESA.
- **Open-Meteo** (CC BY 4.0) with **ERA5** reanalysis (Copernicus Climate Change Service): rain records and forecasts.
- **Background maps** (display only, credited on the map): Esri World Imagery, CARTO, OpenFreeMap, Mapzen/AWS terrain tiles.
- **Research values**: JRC depth–damage functions (Huizinga, de Moel & Szewczyk 2017, doi 10.2760/16510) and the sources listed in `SOURCES.md`.
