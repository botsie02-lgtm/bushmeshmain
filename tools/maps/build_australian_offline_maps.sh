#!/usr/bin/env bash
set -euo pipefail
work="$(realpath -m "$1")"
out="$(realpath -m "$2")"
mkdir -p "$work/natural-earth" "$out"
mode="${3:-all}"
case "$mode" in all|national|regional|sources|natural-earth) ;; *) exit 2;; esac
# Fixed upstream release, actual source file hashes recorded by the generator.
ne="https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2"
for layer in \
  10m_physical/ne_10m_land \
  10m_physical/ne_10m_lakes \
  10m_physical/ne_10m_rivers_lake_centerlines \
  10m_cultural/ne_10m_admin_1_states_provinces_lines \
  10m_cultural/ne_10m_admin_1_states_provinces \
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
if [ "$mode" = natural-earth ]; then exit 0; fi
if [ "$mode" = all ] || [ "$mode" = national ]; then
  python tools/maps/build_australian_offline_maps.py --natural-earth "$work/natural-earth" --output "$out" --region australia
  (cd "$out" && sha256sum -c australia.sha256)
fi
if [ "$mode" = national ]; then exit 0; fi

# Prefer a state extract and supplier MD5. Alternate public raw-data providers
# are only used after a failed acquisition, never as an unreported substitute.
if [ ! -s "$work/victoria.osm.pbf" ]; then
  acquired=0
  for host in download.geofabrik.de download-ext.geofabrik.de download-ext2.geofabrik.de; do
    url="https://$host/australia-oceania/australia/victoria-latest.osm.pbf"
    echo "Trying raw OSM source: $url"
    if curl -fLSs --retry 2 --retry-all-errors --connect-timeout 15 --max-time 600 --max-filesize 800000000 "$url" -o "$work/victoria.osm.pbf.part" &&
       curl -fLSs --retry 2 --connect-timeout 15 --max-time 60 "$url.md5" -o "$work/victoria.md5.part"; then
      expected="$(cut -d' ' -f1 "$work/victoria.md5.part")"
      actual="$(md5sum "$work/victoria.osm.pbf.part" | cut -d' ' -f1)"
      if [ "$expected" = "$actual" ]; then
        mv "$work/victoria.osm.pbf.part" "$work/victoria.osm.pbf"
        printf 'URL: %s\nSupplier MD5: %s\n' "$url" "$actual" > "$work/OSM-SOURCE.txt"
        acquired=1
        break
      fi
      echo "::warning::Supplier MD5 did not match for $url; rejected"
    fi
    rm -f "$work/victoria.osm.pbf.part" "$work/victoria.md5.part"
  done
  if [ "$acquired" -eq 0 ]; then
    # BBBike publishes a nationwide PBF; OsmAnd also publishes a state PBF.
    # No publisher checksum is assumed for these endpoints. TLS transfer,
    # complete PBF decoding, bounds/feature gates and actual SHA-256 apply.
    for url in \
      "https://builder.osmand.net/osm-extract/australia-oceania_victoria_australia-oceania/australia-oceania_victoria_australia-oceania.pbf" \
      "https://data.bbbike.org/osm/pbf/region/australia-oceania/australia.osm.pbf" \
      "https://download.bbbike.org/osm/pbf/region/australia-oceania/australia.osm.pbf"; do
      echo "Trying alternate raw OSM source: $url"
      if curl -fLSs --retry 2 --retry-all-errors --connect-timeout 15 --max-time 900 --max-filesize 1600000000 "$url" -o "$work/victoria.osm.pbf.part" &&
         osmium fileinfo -e "$work/victoria.osm.pbf.part" -F pbf > "$work/osm-fileinfo.txt"; then
        mv "$work/victoria.osm.pbf.part" "$work/victoria.osm.pbf"
        printf 'URL: %s\nSupplier checksum: not supplied by this endpoint; actual SHA-256 and full decode recorded\n' "$url" > "$work/OSM-SOURCE.txt"
        acquired=1
        break
      fi
      rm -f "$work/victoria.osm.pbf.part"
    done
  fi
  test "$acquired" -eq 1 || { echo "::error::No permitted regional OSM raw-data source could be acquired"; exit 1; }
fi
test -s "$work/OSM-SOURCE.txt"
{
  echo "Natural Earth release v5.1.2: $ne"
  cat "$work/OSM-SOURCE.txt"
  sha256sum "$work/victoria.osm.pbf"
  osmium fileinfo "$work/victoria.osm.pbf"
  osmium --version
  python -m pip freeze
} > "$out/SOURCE-PROVENANCE.txt"
if [ "$mode" = sources ]; then exit 0; fi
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
