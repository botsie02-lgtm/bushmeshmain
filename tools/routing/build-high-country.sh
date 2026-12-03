#!/usr/bin/env bash
set -euo pipefail
root="$(pwd)"
mkdir -p routing-output
echo 'b271c01b7197858d908058b749a62f43bb9d0a0c663186707d0dc24a2ced76a3  accepted-source/high-country.osm.pbf' | sha256sum -c
rev=a919bb6b64d61d12f79ea5466d5cf599a39714ad
git clone --no-checkout https://github.com/valhalla/valhalla.git "$RUNNER_TEMP/valhalla"
git -C "$RUNNER_TEMP/valhalla" checkout --detach "$rev"
git -C "$RUNNER_TEMP/valhalla" submodule update --init --recursive
test "$(git -C "$RUNNER_TEMP/valhalla" rev-parse HEAD)" = "$rev"
git -C "$RUNNER_TEMP/valhalla" submodule status --recursive > routing-output/SUBMODULES.txt
docker build -f "$RUNNER_TEMP/valhalla/docker/Dockerfile" --build-arg CONCURRENCY=2 --build-arg VERSION_MODIFIER="$rev" -t bushmesh-valhalla-research "$RUNNER_TEMP/valhalla"
docker image inspect bushmesh-valhalla-research --format '{{.Id}}' > routing-output/ENGINE-IMAGE.txt
docker run --rm --network none -v "$root/accepted-source:/source:ro" -v "$root/routing-output:/data" bushmesh-valhalla-research bash -euc '
  cd /data
  valhalla_build_config > default.json
  python3 -c "import json; p=json.load(open(\"default.json\")); p[\"mjolnir\"].update(tile_dir=\"/data/tiles\",tile_extract=\"/data/graph.tar\",admin=\"/data/admin.sqlite\"); p[\"mjolnir\"].pop(\"tile_url\",None); json.dump(p,open(\"config.json\",\"w\"))"
  valhalla_build_admins -c config.json /source/high-country.osm.pbf
  valhalla_build_tiles -c config.json /source/high-country.osm.pbf
  valhalla_build_extract -c config.json
  test -s graph.tar
'
sudo chown -R "$(id -u):$(id -g)" routing-output
python3 - <<'PY'
import hashlib,json,pathlib
p=pathlib.Path("routing-output")
with (p/"graph.tar").open("rb") as f: digest=hashlib.file_digest(f,"sha256").hexdigest()
(p/"manifest.json").write_text(json.dumps({"schemaVersion":1,"packageId":"high-country-routing-research","engineVersion":"3.9.2","engineCommit":"a919bb6b64d61d12f79ea5466d5cf599a39714ad","graphSha256":digest,"sourcePbfSha256":"b271c01b7197858d908058b749a62f43bb9d0a0c663186707d0dc24a2ced76a3","coverage":[146.05,-37.55,147.65,-36.65],"qualification":"research only; clipped boundaries; no closure or 4WD guarantee"},indent=2))
PY
cp accepted-source/high-country.osm.pbf routing-output/
cp "$RUNNER_TEMP/valhalla/LICENSE.md" routing-output/VALHALLA-LICENSE.md
printf '%s\n' 'OpenStreetMap contributors — ODbL 1.0 https://www.openstreetmap.org/copyright' > routing-output/LICENCES.txt
(cd routing-output && sha256sum graph.tar config.json manifest.json high-country.osm.pbf > SHA256SUMS && sha256sum -c SHA256SUMS)
