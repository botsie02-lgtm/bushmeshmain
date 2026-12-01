# Advanced navigation — native qualification repair and artifact provenance

## Exact baseline and failure

Baseline `c02ef858bda03c03d168b54ea6b58d0c160b4662`, workflow [46554902062](https://github.com/botsie02-lgtm/bushmeshmain/actions/runs/46554902062), native job [142330959059](https://github.com/botsie02-lgtm/bushmeshmain/actions/runs/46554902062/job/142330959059). Application, accepted-map verification, Android build and UI passed; approved APK publication was skipped because the native script exited 1. HistoryNativeStorageTest passed 5 tests and ConvoyGpxImportTest passed 2 tests. The trip-scale check read instrumentation stdout rather than the tagged logcat record. Actual log at 2026-12-01T01:50:18Z:

```
12-01 01:50:11.820  5213  5225 I BushMeshHistoryScale: CONVOY_TRIP_NATIVE_SCALE points=6000 bytes=873899 envelopeBytes=1165240 writeMs=257 readMs=246 pssKb=98481
```

These are emulator measurements for synthetic native encrypted storage, not physical driving results. Repair series through `47d19a695dd1c3bfe9cf24b45f0402213b9e7b2d` (the initial patch required literal shell-regex quoting and removal of a duplicated suffix): clear main log buffer before isolated HistoryNativeStorageTest, capture the tagged evidence immediately after the test and before GPX instrumentation, retain the original three history scale requirements, require successful native instrumentation with the named benchmark and exactly one complete numeric trip record. Report reset, capture and trip evidence separately; failures remain fatal. No fabricated markers or waived checks. Exit-time fallback diagnostics are written separately so they cannot overwrite the scoped capture. The qualification application job checks the complete shell script syntax before running regression tests.

## Accepted maps (unchanged)

Accepted generator baseline `1d6685c96673780b9cf42a9c21a4b4a132b70bc2`, run 46351522554. Reverified copies: [artifact 15442683424](https://github.com/botsie02-lgtm/bushmeshmain/actions/runs/46554902062/artifacts/15442683424) (ZIP SHA-256 `9e17c50f52559c5e2e8299228bbc42a1fb497c495002a85ca905ca4502bfc5c6`).

| File | Bytes | SHA-256 |
|---|---:|---|
| australia.mbtiles | 3080192 | 052af46c30144dce3abfcb4473c2a47240765afe1af9ce42808ab75b1b74b7ad |
| melbourne.mbtiles | 90525696 | 551d789d960a27d58308c0720388afe37fa4cfaafd4e9a158ef18ab885ded997 |
| high-country.mbtiles | 24162304 | 9058991c435b30164428f0f03614b1d62ee1a294b1cfe9d2c3afbfecc6332993 |

Exact retained regional OSM source clip from run 46351522554, artifact 15347395738, High Country PBF SHA-256 `b271c01b7197858d908058b749a62f43bb9d0a0c663186707d0dc24a2ced76a3`. © OpenStreetMap contributors, ODbL 1.0. Natural Earth public domain.

## Optional High Country terrain edition — successful generation

- Source commit: `1643c4db167e7202c6ec290aea67fb24b9c3a0f7`.
- Run [46554746601](https://github.com/botsie02-lgtm/bushmeshmain/actions/runs/46554746601), job 142326870560, succeeded.
- [Artifact 15444510039](https://github.com/botsie02-lgtm/bushmeshmain/actions/runs/46554746601/artifacts/15444510039): 498822658 bytes, ZIP SHA-256 `93d8e13ba642c0a36619f006b1dc25264689b2197cfc191903bd891147d6e9fd`.
- `high-country-terrain.mbtiles`: 374870016 bytes, SHA-256 `605e6f4b76b0f92cd1eb2388cbe68ee9bad1ad3b78c101492ca6b7fda3e91df2`.
- Manifest ID `bushmesh-vic-high-country-terrain-v1`, version `605e6f4b76b0f92c`, 5277 raster tiles, z10–14, 256 px; coverage west 146.05, south -37.55, east 147.65, north -36.65.
- Source: Geoscience Australia SRTM-derived 1 second smoothed DEM v1.0, product 72759, CC BY 4.0. https://dea-public-data.s3-ap-southeast-2.amazonaws.com/projects/elevation/ga_srtm_dem1sv1_0/dems1sv1_0.tif
- S3 version `6gPviogILjM2GiniVjas.eIbd5dh2NkJ`; ETag `34c2ac3927ece1035fd7dd588d8b127c-4567` (multipart ETag, not SHA-256).
- Original regional DEM clip SHA-256 `5597fa009b497aae0c11897188f66e896c5469d3aa3f4f38ccf5930426ec34af`; projected clip `58df02d384e5042d3d430343fdc7162a9382cc7bd8cd44fbb4ec50546969b3bb`.
- 30 m projected resolution; regional source elevation 1.77–1983.95 m; 20 m contour interval.
- Renderer SHA-256 `de90037434c51257a126010eac389d5fe2e28e1371619a88470bc049eb32fdfb`; base generator `069755e712de36806e58f97f47eca6b90432c261aad3864d240e708aec25639a`.
- Actual log `TERRAIN_RENDER_VALIDATED 346423296 53691635` (shaded pixels, contour pixels), archive checksum OK. Artifact contains manifest, preview, raw regional source, licence, fingerprints and raster validation outputs.
- Optional operator-reviewed import; not part of the default bundled map, not yet physically accepted. Retain all three original archives unchanged. Contours are derived approximations, not survey-grade navigation.

## Regional road graph — successful Linux research

- Source commit `c02ef858bda03c03d168b54ea6b58d0c160b4662`.
- [Run 46554902064](https://github.com/botsie02-lgtm/bushmeshmain/actions/runs/46554902064), job 142327393442, succeeded.
- [Artifact 15443560380](https://github.com/botsie02-lgtm/bushmeshmain/actions/runs/46554902064/artifacts/15443560380), 14549564 bytes, ZIP SHA-256 `c03500aaef667aad7a0d0451ea45eb0b4df7d0d27d95ce787edf4a8649363156`.
- OSRM v5.27.1 (BSD-2-Clause); image digest `sha256:855614a38f464b0558a2ad6eaa7cb8c139f39887da9b38b485ce453c6e6e6124`. Same exact retained OSM clip above.
- Network-isolated graph proof: `OFFLINE_OSRM_GRAPH_PROOF 132 17242.4 888.3` (geometry points, metres, seconds); outside-coverage rejection passed. Individual checksums verified before upload.
- The archive includes real graph files and source PBF, engine digest, route response, rejection response, licences, size record and checksums. Standard car profile, not certified for 4WD access, track legality, closures or safety.
- This is a Linux-hosted proof only. No Android road-routing engine is attached. Operational direct-to-waypoint remains straight-line guidance; imported GPX routes remain references.

Artifact links above refer to successful immutable workflow runs; do not regenerate or overwrite them as part of the qualification-only repair. GitHub Actions retention applies (accepted maps 14 days; research artifacts 30 days); download and independently retain original archives before expiry.

## Qualification policy

Keep the complete application, exact accepted map, Android native build/JVM, Android 16 native and UI instrumentation, APK signing and provenance gates. Only the publish-approved job may label an APK qualified. A signed build input alone is not an approved APK. Record the new run and APK checksum from its actual publish result, not from the old failed run. Physical Galaxy S22+ validation and integration approval remain separate.
