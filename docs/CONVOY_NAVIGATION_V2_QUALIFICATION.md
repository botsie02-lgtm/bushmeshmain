# Independent V2 feasibility qualification (Worker 7)

Authorised base: e9352dacd6c2c60e64bd59ce96048cdf7afb3e3b.
No production changes or approved publication. Q0 source/dependencies; Q1 contracts and simulator; Q2 regional data; Q3 native execution; Q4 authorised integrated APK; Q5 physical acceptance. A synthetic fixture is not Q2, static ELF is not Q3, a signed APK is not Q4.

## Reproduction

Run from qualification checkout:

    python3 -m unittest discover -s tools/qualification/navigation-v2 -p 'test_*.py' -v
    npm ci
    npx jest --runInBand --testMatch '**/routeProbe.ts'
    bash -n tools/qualification/navigation-v2/run_native_probe.sh

The route probes intentionally fail on actual counterexamples. Do not mark expected failures as passes or include them in an approved result. Standard Jest discovery remains unchanged. Re-run these probes against pinned candidate sources in a separate disposable checkout (copy only qualification test files, not feature production files). Record both source and qualification SHAs, git diff and exit code. A worker must provide its exact commit, build and run IDs, dependency lockfiles, APK and instrumentation digests, package digests and native test class names. No merging worker branches.

Static native audit:

    python3 tools/qualification/navigation-v2/check_artifacts.py apk APK EXPECTED_SHA --require-lib libreactnative.so --require-lib ACTUAL_FEATURE_LIBRARY

Replace ACTUAL_FEATURE_LIBRARY with actual resolved name(s), not a guess. Inspect each AAR and resolved Maven dependency graph, compare native library hashes where applicable, check ELF machine and all PT_LOAD alignments and uncompressed ZIP offsets. Static audit is deliberately strict across all four existing ABIs. Use SDK zipalign -c -P 16 -v 4 APK and apksigner verify --verbose --print-certs APK independently. Verify actual signer against approved field-test certificate. Record actual page size on a 16 KiB Android environment and exercise the real native code; x86_64 emulator success alone is not arm64 or 16 KiB runtime proof.

Regional audit: supply trusted manifest digest through a separately approved record, not the package itself. The independent normalised manifest is JSON with region "victorian-high-country", source_pbf_sha256 and components [{role,path,bytes,sha256}]. Required roles: vector PMTiles V3 MVT, SQLite search, routing graph (may span files). Adapt real worker manifest losslessly, preserving original digest and translation provenance. Confirm source PBF bytes independently, generator versions/digests, licence/attribution, coverage, resource assets and graph engine compatibility. The structural checker does not parse MVT payloads or validate graph semantics. No package activation claim from checksum alone.

    python3 tools/qualification/navigation-v2/check_artifacts.py package ROOT MANIFEST TRUSTED_SHA

Native runner on a disposable emulator only:

    bash tools/qualification/navigation-v2/run_native_probe.sh SOURCE_SHA APK APK_SHA TEST_APK TEST_SHA CLASS EXPECTED_COUNT OUT

The supplied source identity must be linked to build workflow and independently verified provenance. Use real native scenario classes from feature implementations and review their assertions before running. The runner captures raw instrumentation, logcat, meminfo, frame stats and page size. Airplane mode is not proof of zero attempted network requests: capture all app network attempts including DNS/socket failures with instrumentation or a controlled network namespace/traffic observation. Require zero. No retry until pass. Run legacy runtime script with all three BUSHMESH_REQUIRE_* flags and both native/UI modes, exactly as existing integrated workflow, on the identical APK; retain all three keyboard rounds, exact drafts, offline 1.30 font cold restart, settings, microphone and raster fixtures. Run full Jest, tsc, lint, simulator, map fixture tests, native JVM and release/instrumentation compilation. Do not alter existing approved publication conditions.

## Independent acceptance matrix

| Worker | Q0 | Q1 | Q2 | Q3 | Required evidence |
|---|---|---|---|---|---|
| 1 renderer | baseline only | blocked | blocked | blocked | actual resolved MapLibre/AAR/ABI audit; real PMTiles with all local resources; screenshots and renderer telemetry; camera and fallback; 50 mount cycles; missing resources; no network attempts |
| 2 data | baseline only | blocked | blocked | blocked | exact retained regional PBF and digests, generator/profile pins, real vector/search/graph; independent map/search/routing coverage; corrupt/missing/incompatible package rejection, interrupted install preserves active pack |
| 3 routing | baseline only | probes added, execution pending | blocked | blocked | genuine native adapter, real graph route with verified geometry and access/one-way tags; route failure, cancellation and stale completion; deviations, parallel roads, switchbacks, false arrival, offline reroute |
| 4 GPS | baseline only | blocked | not applicable | blocked | actual protocol/firmware and local node read-only request review; actual source clocks/freshness; unavailable/stale/conflict transitions; no cached/configured position presented as live; no arbitrary CLI or remote telemetry |

Initial comparison of workers 1–4 returned identical to authorised base. Update matrix using exact SHAs and actual runs, not branch reports. Q4 and Q5 remain unapproved/outstanding for every worker. Native tests must prove production execution and genuine regional data, not mock engines or screenshots alone.

## Benchmarks

Freeze exact workload (source/APK/data, device model, API, ABI, page size, free storage, temperature, network/BLE, renderer and engine versions). Keep raw monotonic timings and every failure. At least 30 attempted operations for repeatable workloads; null/failed samples fail the latency validator, not silently omitted.

    python3 tools/qualification/navigation-v2/check_artifacts.py latency samples.json search
    python3 tools/qualification/navigation-v2/check_artifacts.py latency samples.json route
    python3 tools/qualification/navigation-v2/check_artifacts.py latency samples.json reroute

Warm search P95 <=300 ms; regional route/reroute P95 <=5000 ms. Capture first *useful rendered* frame <=3000 ms, not view mount. Standard pan/zoom workload target average 50 FPS, interactive floor 30 FPS, jank <10%; specify frame-time method and refresh rate (gfxinfo alone may miss native surface frames). Measure at least 50 mount/unmount cycles and confirm resources released. Record PSS, native heap, disk peak, battery and thermal time series, establish budgets with matched V1 runs before final release. Four-hour stationary and two-hour moving sessions. For ordinary Radio messages under navigation load, use same radio config, topology, offered load and payloads as baseline; record queue admission-to-send and delivery/ack separately, losses, retries and P95; <=10% regression with no starvation. Do not infer throughput from synthetic simulator alone.

## Galaxy S22+ and multiple physical MeshCore nodes

Use exact authorised artifact and its SHA-256, record Android API, build, ABI/page size, app upgrade history, radio model and firmware (pseudonymised device IDs). Use three phones and three nodes if available, at least one GPS-equipped actual vehicle node. Obtain participant consent; use isolated authorised private test scope, no credentials or personal route histories in published logs. Internet off, Bluetooth on; no production firmware flashing or destructive CI commands on personal phones. Passenger operates tests during movement; stop safely for fault injections. Record scenario ID, outcome passed/failed/blocked/not-run, actual environment, source/APK/data identity, raw evidence filenames, failure reason. Do not mark blocked as passed.

1. Exact install identity and startup.
2. Upgrade and preservation of existing data.
3. Settings entry from Radio, Device and Convoy.
4. Three keyboard rounds with exact multiline draft and back navigation.
5. Offline dictation, read-aloud and automatic Convoy microphone.
6. Genuine vector render offline with local glyphs/sprites.
7. Enlarged-font cold restart and retained map/waypoint.
8. Vector failure and raster fallback.
9. Pan/zoom/rotation/styles and useful frame timing.
10. Waypoint creation/persistence.
11. Genuine regional search and no-result cases.
12. Separate map/search/route coverage, including gaps between vertices.
13. Real High Country route and independent geometry reference.
14. Access restrictions on frozen source; no driving illegal or closed roads.
15. Intermediate stops and route cancellation.
16. Progress, parallel roads, switchbacks and false arrival.
17. Safe route deviation and offline rerouting.
18. Live Android GPS, accuracy and freshness.
19. Actual local vehicle-node GPS and firmware diagnostics.
20. Node GPS loss, stale status and approved fallback.
21. Conflicting fixes and clock differences, recovery.
22. Real multi-vehicle markers and reception age.
23. Shared destination explicit consent, no automatic start.
24. Revision, withdrawal and dataset mismatch.
25. Wrong-scope and unauthorised event rejection.
26. Duplicate, replay and out-of-order rejection on isolated test scope.
27. Reconnect and changed radio configuration; queued work invalidation.
28. Ordinary Radio latency under navigation queue pressure.
29. Corruption, missing resources, low storage, interrupted install and rollback.
30. Four-hour stationary and two-hour moving endurance; memory, battery, thermal and crash/ANR evidence.

This is the proposed physical register from the initial handover, pending reconciliation with the original Master brief. No physical execution is claimed.
