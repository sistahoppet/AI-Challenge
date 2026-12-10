"""Coordinate transforms shared by the OpenMapTiles dataset exporters."""

import math
from dataclasses import dataclass


@dataclass(frozen=True)
class TileGrid:
    zoom: int
    extent: int = 4096

    def column(self, longitude):
        return (longitude + 180) / 360 * 2**self.zoom

    def row(self, latitude):
        angle = math.radians(latitude)
        return (
            (1 - math.log(math.tan(angle) + 1 / math.cos(angle)) / math.pi)
            / 2
            * 2**self.zoom
        )

    def lonlat(self, x, y):
        scale = 2**self.zoom
        return x / scale * 360 - 180, math.degrees(
            math.atan(math.sinh(math.pi * (1 - 2 * y / scale)))
        )


def tile_url(session):
    response = session.get("https://tiles.openfreemap.org/planet", timeout=30)
    response.raise_for_status()
    return response.json()["tiles"][0]
