#!/usr/bin/env bash
set -euo pipefail
work="$(realpath -m "$1")"
out="$(realpath -m "$2")"
mkdir -p "$work/natural-earth" "$out"
# Fixed upstream release, actual source file hashes recorded by the generator.
ne="https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2"
for layer in \
  10m_physical/ne_10m_land \
  10m_physical/ne_10m_lakes \
  10m_physical/ne_10m_rivers_lake_centerlines \
  10m_cultural/ne_10m_admin_1_states_provinces_lines \
  10m_cultural/ne_10m_roads \
  10m_cultural/ne_10m_populated_places; do
  mkdir -p "$work/natural-earth/$(dirname "$layer")"
  for ext in shp shx dbf; do
    dest="$work/natural-earth/$layer.$ext"
    if [ ! -s "$dest" ]; then
      curl -fLSs --retry 3 --connect-timeout 20 --max-time 240 "$ne/$layer.$ext" -o "$dest.part"
      mv "$dest.part" "$dest"
    fi
  done
done
python tools/maps/build_australian_offline_maps.py --natural-earth "$work/natural-earth" --output "$out" --region australia
url="https://download.geofabrik.de/australia-oceania/australia/victoria-latest.osm.pbf"
if [ ! -s "$work/victoria.osm.pbf" ]; then
  curl -fLSs --retry 3 --max-time 600 --max-filesize 800000000 "$url" -o "$work/victoria.osm.pbf.part"
  curl -fLSs --retry 3 --max-time 60 "$url.md5" -o "$work/victoria.md5"
  mv "$work/victoria.osm.pbf.part" "$work/victoria.osm.pbf"
fi
expected="$(cut -d' ' -f1 "$work/victoria.md5")"
actual="$(md5sum "$work/victoria.osm.pbf" | cut -d' ' -f1)"
test "$expected" = "$actual"
{
  echo "Natural Earth release v5.1.2: $ne"
  echo "OSM source: $url"
  echo "OSM upstream MD5: $actual"
  sha256sum "$work/victoria.osm.pbf"
  osmium fileinfo "$work/victoria.osm.pbf"
  osmium --version
  python -m pip freeze
} > "$out/SOURCE-PROVENANCE.txt"
for region in melbourne high-country; do
  case "$region" in
    melbourne) bbox="144.62,-38.15,145.51,-37.49";;
    high-country) bbox="146.02,-37.58,147.68,-36.62";;
  esac
  clip="$work/$region.osm.pbf"
  if [ ! -s "$clip" ]; then
    osmium extract --strategy complete_ways --bbox "$bbox" -o "$clip" "$work/victoria.osm.pbf"
  fi
  python tools/maps/build_australian_offline_maps.py --natural-earth "$work/natural-earth" --output "$out" --region "$region" --osm "$clip"
done
python - "$out" <<'PY'
import json, sys
from pathlib import Path
out = Path(sys.argv[1])
regions = [json.loads((out / f"{name}.manifest.json").read_text()) for name in ("melbourne", "high-country")]
(out / "regions.json").write_text(json.dumps(regions, ensure_ascii=False, indent=2) + "\n")
PY
(cd "$out" && sha256sum -c australia.sha256 && sha256sum -c melbourne.sha256 && sha256sum -c high-country.sha256)
