"""Export town and village names for the study area from OpenStreetMap map tiles (OpenFreeMap, free, no key).
The app uses them to count people and buildings per town (Anna's questions 1 and 4: "name the areas").
Writes data/towns.geojson: points with name and class (city, town, village, suburb, hamlet).
Usage: python scripts/export_towns.py [--bbox W S E N]
External source: (c) OpenStreetMap contributors (ODbL), tiles by OpenFreeMap. Not part of the challenge data.
"""

import argparse
import json
import pathlib

import mapbox_vector_tile as mvt
import requests
from tile_grid import TileGrid, tile_url

ap = argparse.ArgumentParser()
ap.add_argument("--bbox", nargs=4, type=float, default=[5.60, 50.55, 5.96, 50.64])
ap.add_argument(
    "--out", default=str(pathlib.Path(__file__).resolve().parent.parent / "data")
)
a = ap.parse_args()
W, S, E, N = a.bbox
tiles = TileGrid(12)  # zoom 12 carries towns, villages and suburbs
session = requests.Session()
URL = tile_url(session)
KEEP = {"city", "town", "village", "suburb", "hamlet"}
seen, out = set(), []
for X in range(int(tiles.column(W)), int(tiles.column(E)) + 1):
    for Y in range(int(tiles.row(N)), int(tiles.row(S)) + 1):
        r = session.get(URL.format(z=tiles.zoom, x=X, y=Y), timeout=30)
        if not r.ok:
            print("tile failed", X, Y, r.status_code)
            continue
        for f in (
            mvt.decode(r.content, default_options={"y_coord_down": True})
            .get("place", {})
            .get("features", [])
        ):
            p = f["properties"]
            g = f["geometry"]
            if p.get("class") not in KEEP or g["type"] != "Point" or not p.get("name"):
                continue
            lon, lat = tiles.lonlat(
                X + g["coordinates"][0] / tiles.extent,
                Y + g["coordinates"][1] / tiles.extent,
            )
            if not (W <= lon <= E and S <= lat <= N) or p["name"] in seen:
                continue
            seen.add(p["name"])
            out.append(
                {
                    "type": "Feature",
                    "geometry": {
                        "type": "Point",
                        "coordinates": [round(lon, 5), round(lat, 5)],
                    },
                    "properties": {"name": p["name"], "class": p["class"]},
                }
            )
pathlib.Path(a.out, "towns.geojson").write_text(
    json.dumps({"type": "FeatureCollection", "features": out})
)
print(len(out), "places:", sorted({f["properties"]["class"] for f in out}))
