#!/usr/bin/env python3
"""Render licensed vector source data into bounded, standalone PNG MBTiles.
No network access here; input files and source provenance are supplied explicitly.
"""
import argparse
import hashlib
import io
import json
import math
import platform
import sqlite3
from collections import Counter
from pathlib import Path

import osmium
import PIL
from PIL import Image, ImageDraw, ImageFont
import shapefile
import shapely
from shapely.geometry import Point, LineString, box, shape
from shapely.ops import transform
from shapely.strtree import STRtree

FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"
LABEL = ImageFont.truetype(FONT, 11)
SMALL = ImageFont.truetype(FONT, 9)
WORLD_CONTEXT = (-180, -85.05112878, 180, 85.05112878)
CAPITALS = {"Darwin", "Hobart", "Canberra", "Sydney", "Melbourne", "Brisbane", "Perth", "Adelaide"}
CONFIG = {
    "australia": ("bushmesh-au-builtin-v1", "Australia overview", (110, -46, 155, -9), 3, 8, 80),
    "melbourne": ("bushmesh-melbourne-region-v1", "Melbourne and surrounds", (144.65, -38.12, 145.48, -37.52), 10, 15, 512),
    "high-country": ("bushmesh-vic-high-country-v1", "Victorian High Country — Mansfield to alpine region", (146.05, -37.55, 147.65, -36.65), 10, 14, 512),
}
NE_LAYERS = [
    ("10m_physical", "ne_10m_land", "land", 3),
    ("10m_physical", "ne_10m_lakes", "water", 4),
    ("10m_physical", "ne_10m_rivers_lake_centerlines", "river", 5),
    ("10m_cultural", "ne_10m_admin_1_states_provinces_lines", "boundary", 3),
    ("10m_cultural", "ne_10m_admin_1_states_provinces", "state", 4),
    ("10m_cultural", "ne_10m_roads", "major", 5),
    ("10m_cultural", "ne_10m_populated_places", "place", 3),
]
STYLES = {
    "land": ("#e9edda", 1), "water": ("#a9cfdf", 1),
    "river": ("#7aaec8", 1), "boundary": ("#8b8e86", 1),
    "major": ("#c38a49", 2), "road": ("#fffbef", 2),
    "track": ("#9b7858", 1), "place": ("#263e40", 1),
    "camp": ("#24623f", 1), "state": ("#60706c", 1), "street-label": ("#454b45", 1),
}
ORDER = {name: i for i, name in enumerate(STYLES)}


def sha(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def px(lon, lat):
    lat = max(-85.05112878, min(85.05112878, lat))
    return ((lon + 180) / 360 * 256,
            (1 - math.asinh(math.tan(math.radians(lat))) / math.pi) * 128)


def project(geometry):
    # shapely.ops.transform supports scalar fallback.
    return transform(px, geometry)


def add(features, geometry, kind, minimum, name="", priority=0):
    if geometry.is_empty:
        return
    features.append((project(geometry), kind, minimum, str(name)[:90], priority))


def load_natural_earth(root, bounds, overview):
    features = []
    clip = box(*bounds).buffer(2)
    for category, layer, kind, minimum in NE_LAYERS:
        layer_clip = box(*WORLD_CONTEXT) if overview and kind in {"land", "water"} else clip
        reader = shapefile.Reader(str(root / category / layer), encoding="utf-8", encodingErrors="replace")
        for record in reader.iterShapeRecords():
            s = record.shape
            if s.shapeType == 0:
                continue
            if hasattr(s, "bbox") and not layer_clip.intersects(box(*s.bbox)):
                continue
            geometry = shape(s.__geo_interface__)
            if not geometry.is_valid:
                geometry = shapely.make_valid(geometry)
            geometry = geometry.intersection(layer_clip)
            attrs = {k.lower(): v for k, v in record.record.as_dict().items()}
            name = attrs.get("name") or attrs.get("nameascii") or ""
            rank = int(attrs.get("scalerank") or 0)
            zoom = minimum
            if kind == "state":
                if not overview or attrs.get("adm0_a3") != "AUS" or geometry.is_empty:
                    continue
                geometry = geometry.representative_point()
                name = name.upper()
            elif kind == "place":
                population = int(attrs.get("pop_max") or 0)
                zoom = 3 if name in CAPITALS or population >= 500000 else 5 if population >= 50000 else 6 if population >= 5000 else 7
            elif kind == "major":
                zoom = 4 if rank <= 3 else 5 if rank <= 6 else 6
            add(features, geometry, kind, zoom, name if kind in {"place", "state"} else "", rank)
    # Each source must actually contribute Australian features.
    counts = Counter(f[1] for f in features)
    for required in (("land", "water", "river", "boundary", "major", "place", "state") if overview else ("land",)):
        if not counts[required]:
            raise ValueError(f"Natural Earth missing {required}")
    return features


def load_osm(path, bounds):
    features = []
    clip = box(*bounds).buffer(.03)
    major = {"motorway", "trunk", "primary", "secondary", "tertiary",
             "motorway_link", "trunk_link", "primary_link", "secondary_link"}
    local = {"residential", "unclassified", "service", "living_street", "pedestrian"}
    tracks = {"track", "path", "footway", "cycleway", "bridleway"}
    class Handler(osmium.SimpleHandler):
        def node(self, node):
            if not node.location.valid():
                return
            t = node.tags
            kind = t.get("place")
            camp = t.get("tourism") in {"camp_site", "caravan_site", "wilderness_hut", "alpine_hut"}
            if not camp and kind not in {"city", "town", "village", "hamlet", "suburb", "locality"}:
                return
            p = Point(node.location.lon, node.location.lat)
            if not clip.covers(p):
                return
            name = t.get("name") or ("Campsite" if camp else "")
            if name:
                add(features, p, "camp" if camp else "place", 12 if camp else 10 if kind in {"city", "town"} else 12, name)
        def way(self, way):
            t = way.tags
            h = t.get("highway")
            water = t.get("natural") == "water" or t.get("waterway") == "riverbank"
            camp = t.get("tourism") in {"camp_site", "caravan_site", "wilderness_hut", "alpine_hut"}
            if h not in major | local | tracks and not water and not camp and t.get("waterway") not in {"river", "stream", "creek", "canal"}:
                return
            points = [(n.location.lon, n.location.lat) for n in way.nodes if n.location.valid()]
            if len(points) < 2:
                return
            line = LineString(points).intersection(clip)
            if line.is_empty:
                return
            if h in major | local | tracks:
                kind = "major" if h in major else "track" if h in tracks else "road"
                minimum = 10 if h in {"motorway", "trunk", "primary"} else 12 if h in major else 13
                add(features, line, kind, minimum)
                name = t.get("name") or t.get("ref")
                if name and line.length > .001:
                    add(features, line.representative_point(), "street-label", 13 if h in major else 14 if h in tracks else 15, name)
            elif camp:
                add(features, line.representative_point(), "camp", 12, t.get("name") or "Campsite")
            elif water and len(points) >= 4 and points[0] == points[-1]:
                from shapely.geometry import Polygon
                polygon = shapely.make_valid(Polygon(points)).intersection(clip)
                add(features, polygon, "water", 11)
            else:
                add(features, line, "river", 11 if t.get("waterway") == "river" else 13)
    Handler().apply_file(str(path), locations=True, idx="flex_mem")
    counts = Counter(f[1] for f in features)
    if not counts["major"] or not counts["road"] or not counts["place"]:
        raise ValueError("Insufficient actual OSM features")
    return features


def tiles(bounds, lo, hi, overview=False):
    for z in range(lo, hi + 1):
        factor = 2 ** z
        extent = WORLD_CONTEXT if overview and z <= 4 else bounds
        left, bottom = px(extent[0], extent[1])
        right, top = px(extent[2], extent[3])
        clamp = lambda v: max(0, min(factor - 1, int(v * factor // 256)))
        for x in range(clamp(left), clamp(right) + 1):
            for y in range(clamp(top), clamp(bottom) + 1):
                yield z, x, y


def paint(z, x, y, features, tree, terrain=None):
    factor = 2 ** z
    left, top = x * 256, y * 256
    window = box((left - 2) / factor, (top - 2) / factor,
                 (left + 258) / factor, (top + 258) / factor)
    image = Image.new("RGB", (256, 256), "#b9d9e8")
    draw = ImageDraw.Draw(image)
    def xy(coords):
        return [(a * factor - left, b * factor - top) for a, b, *_ in coords]
    def geometry(g, kind):
        color, width = STYLES[kind]
        if g.geom_type == "Polygon":
            draw.polygon(xy(g.exterior.coords), fill=color)
            for ring in g.interiors:
                draw.polygon(xy(ring.coords), fill="#b9d9e8" if kind == "land" else "#e9edda")
        elif g.geom_type in {"LineString", "LinearRing"}:
            points = xy(g.coords)
            if len(points) >= 2:
                if kind == "road":
                    draw.line(points, fill="#bbbdb0", width=width + 1)
                draw.line(points, fill=color, width=1 if kind == "major" and z <= 4 else width)
        elif hasattr(g, "geoms"):
            for part in g.geoms:
                geometry(part, kind)
    candidates = [features[int(i)] for i in tree.query(window)]
    candidates = [f for f in candidates if f[2] <= z]
    labels = []
    terrain_painted = False
    for g, kind, minimum, name, priority in sorted(candidates, key=lambda f: (ORDER[f[1]], f[4], f[3])):
        if terrain is not None and not terrain_painted and kind != "land":
            terrain.paint(image, z, x, y)
            terrain_painted = True
        if kind in {"place", "camp", "state", "street-label"}:
            if g.geom_type == "Point" and name:
                labels.append((g, kind, name, priority))
        else:
            clipped = g.intersection(window)
            if not clipped.is_empty:
                geometry(clipped, kind)
    if terrain is not None and not terrain_painted:
        terrain.paint(image, z, x, y)
    occupied = []
    for g, kind, name, priority in sorted(labels, key=lambda f: (f[2] not in CAPITALS, f[1] == "street-label", f[3], f[2])):
        a, b = xy([(g.x, g.y)])[0]
        if not 3 <= a < 253 or not 3 <= b < 253:
            continue
        font = SMALL if kind in {"street-label", "state"} else LABEL
        if kind == "state" and z <= 5:
            name = {"WESTERN AUSTRALIA": "WA", "SOUTH AUSTRALIA": "SA", "NORTHERN TERRITORY": "NT", "QUEENSLAND": "QLD", "NEW SOUTH WALES": "NSW", "VICTORIA": "VIC", "TASMANIA": "TAS"}.get(name, "")
            if not name:
                continue
        name = name[:42]
        text_width = draw.textlength(name, font=font)
        tx = min(max(2, a + 4), max(2, 254 - text_width))
        ty = min(max(2, b - 8), 241)
        rectangle = (tx - 2, ty - 2, tx + text_width + 2, ty + 15)
        if any(rectangle[0] < r[2] and rectangle[2] > r[0] and rectangle[1] < r[3] and rectangle[3] > r[1] for r in occupied):
            continue
        occupied.append(rectangle)
        color = STYLES[kind][0]
        if kind == "camp":
            draw.polygon([(a, b - 4), (a - 4, b + 3), (a + 4, b + 3)], fill=color)
        elif kind == "place":
            draw.ellipse((a - 2, b - 2, a + 2, b + 2), fill=color)
        draw.text((tx, ty), name, font=font, fill=color, stroke_width=1, stroke_fill="#f9faf0")
    buf = io.BytesIO()
    image.save(buf, "PNG", optimize=True)
    return buf.getvalue()


def build(name, root, out, pbf, terrain=None):
    pack_id, title, bounds, lo, hi, budget = CONFIG[name]
    if terrain is not None:
        if name != "high-country":
            raise ValueError("Terrain edition is High Country only")
        name, pack_id, title = "high-country-terrain", "bushmesh-vic-high-country-terrain-v1", title + " — terrain"
    archive = out / f"{name}.mbtiles"
    if archive.exists():
        raise ValueError("Refusing to overwrite map")
    features = load_natural_earth(root, bounds, pbf is None)
    if pbf:
        regional = load_osm(pbf, bounds)
        counts = Counter(f[1] for f in regional)
        if name == "high-country" and not all(counts[k] for k in ("track", "river", "camp")):
            raise ValueError("High Country source lacks mapped track, waterway or campsite features")
        if name == "melbourne" and not counts["street-label"]:
            raise ValueError("Melbourne source lacks named roads")
        features.extend(regional)
    tree = STRtree([f[0] for f in features])
    attribution = "Natural Earth (public domain)"
    if pbf:
        attribution += " · © OpenStreetMap contributors (ODbL 1.0) · openstreetmap.org/copyright"
    if terrain is not None:
        attribution += " · © Commonwealth of Australia (Geoscience Australia) 2024, CC BY 4.0 · SRTM-derived DEM; hillshade and 20 m contours modified"
    count = 0
    with sqlite3.connect(archive) as db:
        db.execute("CREATE TABLE metadata(name TEXT PRIMARY KEY,value TEXT NOT NULL)")
        db.execute("CREATE TABLE tiles(zoom_level INTEGER,tile_column INTEGER,tile_row INTEGER,tile_data BLOB)")
        db.execute("CREATE UNIQUE INDEX tile_index ON tiles(zoom_level,tile_column,tile_row)")
        meta = dict(name=title, format="png", type="baselayer", version="1.3",
                    minzoom=str(lo), maxzoom=str(hi), bounds=",".join(map(str, bounds)),
                    attribution=attribution)
        db.executemany("INSERT INTO metadata VALUES (?,?)", sorted(meta.items()))
        for z, x, y in tiles(bounds, lo, hi, pbf is None):
            data = paint(z, x, y, features, tree, terrain)
            if not 0 < len(data) <= 1024 * 1024:
                raise ValueError("Tile exceeds native safety limit")
            db.execute("INSERT INTO tiles VALUES (?,?,?,?)", (z, x, (1 << z) - 1 - y, data))
            count += 1
        if db.execute("PRAGMA integrity_check").fetchone() != ("ok",):
            raise ValueError("SQLite verification failed")
        # Full raster decode, not just a metadata claim.
        for data, in db.execute("SELECT tile_data FROM tiles"):
            with Image.open(io.BytesIO(data)) as img:
                img.load()
                if img.size != (256, 256) or img.format != "PNG":
                    raise ValueError("Unexpected tile image")
    size = archive.stat().st_size
    if not 0 < size <= budget * 1024 * 1024:
        raise ValueError(f"Archive exceeds {budget} MiB limit: {size}")
    digest = sha(archive)
    manifest = dict(schemaVersion=1, id=pack_id, name=title, version=digest[:16],
                    bounds=dict(zip(("west", "south", "east", "north"), bounds)),
                    format="mbtiles", minZoom=lo, maxZoom=hi, tileSize=256,
                    expectedBytes=size, sha256=digest,
                    source=dict(kind="import", displayName=archive.name), attribution=attribution)
    (out / f"{name}.manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
    provenance = dict(manifest=manifest, tileCount=count,
                      overviewContext="Natural Earth global land and water at z3–4" if pbf is None else None,
                      features=dict(Counter(f[1] for f in features)), generatorSha256=sha(Path(__file__)),
                      sourceFiles={str(p.relative_to(root)): sha(p) for p in sorted(root.rglob("*")) if p.is_file()},
                      osmClipSha256=sha(pbf) if pbf else None,
                      terrain=terrain.provenance if terrain is not None else None,
                      runtime=dict(python=platform.python_version(), pillow=PIL.__version__,
                                   shapely=shapely.__version__, sqlite=sqlite3.sqlite_version,
                                   fontSha256=sha(Path(FONT))))
    (out / f"{name}.provenance.json").write_text(json.dumps(provenance, indent=2) + "\n")
    (out / f"{name}.sha256").write_text(f"{digest}  {archive.name}\n")
    print(json.dumps(provenance), flush=True)
    # Representative actual cartography preview, not a fabricated screenshot.
    z = 4 if name == "australia" else hi
    a, b = px((bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2)
    preview = Image.new("RGB", (768, 768))
    x, y = int(a * 2 ** z // 256), int(b * 2 ** z // 256)
    for dx in range(-1, 2):
        for dy in range(-1, 2):
            preview.paste(Image.open(io.BytesIO(paint(z, x + dx, y + dy, features, tree, terrain))),
                          ((dx + 1) * 256, (dy + 1) * 256))
    preview.save(out / f"{name}-preview.png")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--natural-earth", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--region", choices=CONFIG, required=True)
    parser.add_argument("--osm", type=Path)
    args = parser.parse_args()
    if (args.region == "australia") != (args.osm is None):
        parser.error("Regional maps require real OSM source; Australia uses Natural Earth only.")
    args.output.mkdir(parents=True, exist_ok=True)
    build(args.region, args.natural_earth, args.output, args.osm)
