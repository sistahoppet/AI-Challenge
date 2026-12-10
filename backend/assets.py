"""Map incoming HTTP paths to the explorer's public files."""

import re
from pathlib import Path
from urllib.parse import unquote, urlsplit

APP_FILES = {"index.html", "dist/flood-scenario-explorer.html"}
DATA_FILES = {
    "buildings.geojson",
    "buildings_fp.geojson",
    "grid.geojson",
    "municipalities.geojson",
    "observed_2021.geojson",
    "places.geojson",
    "rivers.geojson",
    "roads.geojson",
    "summary.json",
    "towns.geojson",
    "weather.json",
    "q2_measures.json",
}
LOCAL_INPUTS = {"prm.csv", "shelter_capacity.csv"}
GLOBAL_DATA = {"data/params.json", "data/cities/index.json"}
APP_ASSET = re.compile(r"(?:js/(?:[\w-]+/)*[\w-]+\.js|css/[\w-]+\.css)")
AREA_DATA = re.compile(r"data/(?:cities/[\w-]+/)?(?P<filename>[\w.-]+)")


def resolve_asset(
    root: Path, url: str, allow_local_inputs: bool = False
) -> tuple[Path, bool]:
    """Resolve an HTTP path inside an absolute application root.

    The boolean marks an opted-in operational input. The HTTP handler uses
    it to disable caching for that response.
    """
    name = unquote(urlsplit(url).path).lstrip("/")
    if not name:
        name = "index.html"
    area = AREA_DATA.fullmatch(name)
    local = bool(area and area["filename"] in LOCAL_INPUTS)
    allowed = (
        name in APP_FILES
        or name in GLOBAL_DATA
        or APP_ASSET.fullmatch(name)
        or (area and area["filename"] in DATA_FILES)
        or (local and allow_local_inputs)
    )
    if not allowed:
        raise FileNotFoundError(name)
    path = root / name
    # Link targets must use their own public path. A link from an allowed name
    # into another folder could otherwise publish local files by accident.
    if path.resolve() != path or not path.is_file():
        raise FileNotFoundError(name)
    return path, local
