#!/usr/bin/env python3
"""Optional High Country terrain from the actual GA elevation grid, never public map tiles."""
import argparse
import hashlib
import json
import math
from pathlib import Path

import numpy as np
import rasterio
from rasterio.transform import from_bounds
from rasterio.warp import reproject, Resampling
from PIL import Image
import build_australian_offline_maps as base

SOURCE = "https://dea-public-data.s3-ap-southeast-2.amazonaws.com/projects/elevation/ga_srtm_dem1sv1_0/dems1sv1_0.tif"
LICENCE = "CC BY 4.0 (Geoscience Australia, SRTM-derived 1 second DEM v1.0, product 72759)"
HALF = 20037508.342789244


class Terrain:
    def __init__(self, path, source_record):
        self.dataset = rasterio.open(path)
        assert self.dataset.crs.to_epsg() == 3857
        self.elevation = self.dataset.read(1).astype(np.float32)
        valid = np.isfinite(self.elevation) & (self.elevation > -100) & (self.elevation < 3000)
        assert valid.mean() > .99, "Missing or implausible regional elevation"
        assert np.ptp(self.elevation[valid]) > 500, "No meaningful terrain relief"
        self.elevation[~valid] = np.nan
        dy, dx = np.gradient(self.elevation, abs(self.dataset.transform.e), self.dataset.transform.a)
        # Correct projected horizontal distances for local latitude.
        scale = math.cos(math.radians(-37.1))
        dx, dy = dx / scale, dy / scale
        # Light from north-west, altitude 45 degrees.
        self.shade = np.clip((1 + .70710678 * dx - .70710678 * dy) /
                             np.sqrt(2 * (1 + dx * dx + dy * dy)), 0, 1).astype(np.float32)
        self.provenance = dict(source=SOURCE, licence=LICENCE,
                               sourceRecord=json.loads(Path(source_record).read_text()),
                               clippedDemSha256=base.sha(path),
                               minimumMeters=float(np.nanmin(self.elevation)),
                               maximumMeters=float(np.nanmax(self.elevation)),
                               resolutionProjectedMeters=self.dataset.transform.a,
                               contourIntervalMeters=20, rendererSha256=base.sha(Path(__file__)))
        self.painted = 0
        self.contour_pixels = 0

    def tile(self, band, z, x, y):
        span = 2 * HALF / (2 ** z)
        left, top = -HALF + x * span, HALF - y * span
        # One pixel overlap for contour detection across tile boundaries.
        pad = span / 256
        transform = from_bounds(left - pad, top - span - pad, left + span + pad, top + pad, 258, 258)
        dest = np.full((258, 258), np.nan, np.float32)
        reproject(band, dest, src_transform=self.dataset.transform, src_crs=self.dataset.crs,
                  src_nodata=np.nan, dst_transform=transform, dst_crs=self.dataset.crs,
                  dst_nodata=np.nan, resampling=Resampling.bilinear)
        return dest

    def paint(self, image, z, x, y):
        shade = self.tile(self.shade, z, x, y)[1:-1, 1:-1]
        valid = np.isfinite(shade)
        rgb = np.asarray(image).copy()
        land = np.all(rgb == [233, 237, 218], axis=2) & valid
        shade = np.nan_to_num(shade, nan=.7)
        factor = .65 + .45 * shade
        rgb[land] = np.clip(rgb[land] * factor[land, None], 0, 255).astype(np.uint8)
        self.painted += int(land.sum())
        if z >= 13:
            h = self.tile(self.elevation, z, x, y)
            levels = np.floor(h / 20)
            mid = levels[1:-1, 1:-1]
            other_x, other_y = levels[1:-1, 2:], levels[2:, 1:-1]
            contour = land & ((np.isfinite(other_x) & (mid != other_x)) |
                              (np.isfinite(other_y) & (mid != other_y)))
            rgb[contour] = [151, 131, 104]
            self.contour_pixels += int(contour.sum())
        image.paste(Image.fromarray(rgb))


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    for arg in ("natural-earth", "osm", "dem", "source-record", "output"):
        p.add_argument("--" + arg, type=Path, required=True)
    a = p.parse_args()
    a.output.mkdir(parents=True, exist_ok=True)
    terrain = Terrain(a.dem, a.source_record)
    base.build("high-country", a.natural_earth, a.output, a.osm, terrain)
    assert terrain.painted > 100000 and terrain.contour_pixels > 10000
    (a.output / "terrain-render-statistics.json").write_text(json.dumps(
        dict(shadedPixels=terrain.painted, contourPixels=terrain.contour_pixels), indent=2))
    print("TERRAIN_RENDER_VALIDATED", terrain.painted, terrain.contour_pixels)
