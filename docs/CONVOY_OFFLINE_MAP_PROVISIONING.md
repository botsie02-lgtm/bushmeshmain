# Convoy offline maps — development qualification

This branch generates actual raster MBTiles from raw vector data. It never uses public tile servers. No archive sizes, fingerprints or physical acceptance are asserted until the generation and qualification jobs produce evidence.

## Configuration and limits

| Region | Bounds W,S,E,N | Native zoom | Max archive |
|---|---|---|---|
| Australia overview (including Tasmania) | 110,-46,155,-9 | 3–8 | 80 MiB |
| Melbourne and surrounds | 144.65,-38.12,145.48,-37.52 | 10–15 | 512 MiB |
| Victorian High Country | 146.05,-37.55,147.65,-36.65 | 10–14 | 512 MiB |

At zooms 3–4, real global Natural Earth land/water provides viewport context; Australian detail is limited to the stated national bounds. Natural Earth 1:10m is generalized overview geography, not a driving atlas. Regional detail is bounded by actual OSM coverage. No terrain, hillshade, contour lines, complete track coverage, routing, or road-access claims are made. Regional renderer uses named OSM road ways, waterways, settlements and mapped camp features; water polygon styling and road-label placement are preliminary. Representative previews require human review.

## Source and licensing

* Natural Earth release v5.1.2, public domain: https://www.naturalearthdata.com/about/terms-of-use/; land, lakes, river centrelines, state borders, roads and populated places. Generator hashes each actual shapefile component.
* Geofabrik Victoria raw OSM PBF: https://download.geofabrik.de/australia-oceania/australia/victoria.html ; ODbL 1.0, © OpenStreetMap contributors, https://www.openstreetmap.org/copyright. Geofabrik supplier MD5 checked when that provider is used. If unavailable, alternate raw OsmAnd or BBBike extracts may be used; their exact URLs, actual hashes and lack of publisher checksum (where applicable) are recorded. Actual PBF and clip SHA-256 recorded. Preserve the original PBF snapshot for byte-reproducible regeneration; mutable upstream URLs are not immutable version pins. Make source and derivative database generation means available to recipients per ODbL. BBBike city extracts (https://download.bbbike.org/osm/) are an alternative, not the source used here.
* Geoscience Australia SRTM 1-second DEM is a possible CC BY 4.0 terrain source (https://knowledge.dea.ga.gov.au/data/external-data/ga-srtm-1-second-dem/). Not incorporated; would require terrain processing and attribution.
* Original raster style, Pillow + Shapely + pyshp + pyosmium, DejaVu Sans font from distribution package (https://dejavu-fonts.github.io/License.html). Font rasterized into imagery, not distributed as a font file. Tool versions, font and generator hashes recorded. MapLibre/vector PMTiles not used because the existing readers accept raster MBTiles and raster PMTiles only; MBTiles selected for SQLite tooling and native reader reuse.

## Build

On Ubuntu install osmium-tool, fonts-dejavu-core, curl, Python 3.12, and pip packages pinned in the workflow. Run from repo root:

    bash tools/maps/build_australian_offline_maps.sh /tmp/bushmesh-map-sources /tmp/bushmesh-map-output

The output includes archives, manifests, SHA-256, provenance, previews and optional region catalogue. CI stages only Australia and catalogue metadata into APK assets. Optional archives are separate field-test artifacts, not permanent download URLs. Extract the ZIP and select the matching MBTiles in the app's map manager. No manifest/hash pasting for app-bundled region entries. Other user imports retain the existing operator-reviewed workflow.

Native provisioning copies the archive from signed APK assets into private SQLite-readable storage using a bounded stream, verifies length/SHA-256 and raster format before publishing the native receipt. The reserved built-in ID cannot be replaced or removed through ordinary map pack APIs. It is not persisted in removable catalog state. The APK copy plus one private file are necessary with the current SQLite reader. A verified private copy is reused on restart; interrupted partial copies are discarded. Manual browsing centre and zoom are persisted in the existing encrypted map snapshot; no automatic GPS location is persisted by this change. Pan and bounded pinch zoom remain offline. The optional archive selection attempts intersecting ready packs first and falls back to the overview; bounded nearest-parent raster enlargement adds no detail.

## Qualification and limitations

Release Gradle builds fail if the generated bundled assets are missing or do not match their manifest. Mandatory existing application/Radio/UI/native gates are inherited from the isolated field-test workflow. The new workflow verifies the embedded asset archive against its generated manifest, including byte length and actual SHA-256. The Android UI job additionally requires a real loaded raster in airplane mode with location permission denied, verifies the installed archive digest and samples national/Tasmanian coverage, captures a screenshot and repeats in a cold process. Generated map artifacts and previews are not final approval. Human cartographic inspection, physical airplane-mode launch, update data retention, memory/performance, regional coverage and import tests remain necessary. No permanent region hosting exists. The national archive is retained independently even when regional acquisition fails; complete APK approval still requires the full maps job and all application/Android gates. The national overview is intentionally excluded from trip detail readiness coverage, so coarse raster coverage does not imply road-level trip preparedness. An installed optional pack may be removed while the catalogue entry remains available for re-import. No change to signing, package identity, Radio or telemetry.
