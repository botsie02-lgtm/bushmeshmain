#!/usr/bin/env bash
set -euo pipefail
# All source bytes must already be locked and local. No downloads during build.
ROOT="$(cd "$(dirname "$0")" && pwd)"
SNAP="$(realpath "$1")"
OUT="$(realpath -m "$2")"
test ! -e "$OUT"
mkdir -p "$OUT"
python3 "$ROOT/verify-snapshot.py" "$SNAP"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
mkdir "$WORK/java"
tar -xzf "$SNAP/java.tar.gz" -C "$WORK/java" --strip-components=1
JAVA="$WORK/java/bin/java"
"$JAVA" -version 2>"$OUT/java-version.txt"
grep -F '21.0.11' "$OUT/java-version.txt"
cd "$WORK"
"$JAVA" -Xmx5g -jar "$SNAP/planetiler.jar" \
  --osm-path="$SNAP/high-country.osm.pbf" \
  --lake-centerlines-path="$SNAP/lake_centerline.shp.zip" \
  --water-polygons-path="$SNAP/water-polygons-split-3857.zip" \
  --natural-earth-path="$SNAP/natural_earth_vector.sqlite.zip" \
  --download=false --download-osm-tile-weights=false --use-wikidata=false \
  --bounds=146.05,-37.55,147.65,-36.65 --minzoom=9 --maxzoom=14 \
  --tile-format=mvt --output="$OUT/high-country.pmtiles" 2>&1 | tee "$OUT/planetiler.log"
python3 "$ROOT/package.py" "$SNAP" "$OUT"
python3 "$ROOT/validate.py" "$OUT"
