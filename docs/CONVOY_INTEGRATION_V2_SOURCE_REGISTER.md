# Convoy V2 central integration source register

Authorised parent: e9352dacd6c2c60e64bd59ce96048cdf7afb3e3b. Integration branch only; no main merge.

## Exact specialist inputs
| Worker | Exact source | Changed paths against baseline | State at this checkpoint |
|---|---|---:|---|
| 1.1 | e4b23499353f8e15b4cc5e791ef44451780eeb8d | 27 | pending acceptance; no activation |
| 2.1 | bc5947fcbf9aedd28d2bc3e2197593a2c56691b8 | 36 | exact fast-forward, native store and search staged |
| 3 | b8667dabebae045985e2810bedabf160356961bb | 43 | pending routing/session review |
| 4 | 693ed5e7eb6aa776c36ebf1679ce1f8c7eb2a919 | 18 | pending diagnostic-only reconciliation |
| 5 | a03bf99274865923df1c103487941d660f395fb1 | 7 | exact additive blobs staged, no operational transport |
| 6 | d72413e83a3017b64ee7a62ee5f80f4da5f9fdc1 | 8 | exact additive blobs staged, no production mount |
| 7 | d51caf20fc45e781adcd9b76914d16b8afbb3c01 | 18 | pending security guard and candidate reconciliation |

All seven heads verified; all share exact authorised baseline. 155 distinct changed paths, two direct overlaps: android/app/build.gradle (1/4); tools/integration/wave5_security_gate.py (4/7). Do not overwrite either wholesale. Proposed next order: routing/session, diagnostic GPS and security reconciliation, approved vector renderer, then operational composition and independent qualification. Existing native regional store rejects ordinary routing; no new acquisition trust is granted. The actual mounted path is AppProviders → AppShell → MapScreen → ConvoyOperationalMap → ConvoyMap. No application composition changed at this checkpoint.

## Upstream implementation reuse register
Status codes: existing = already present in BushMesh; direct = source actually copied with notices; adapted = independently implemented behaviour with source and test evidence; pending = not yet implemented. No direct or adapted reuse newly claimed at this checkpoint.

| Source pin | Actual inspected source path | Target / adaptation | Status |
|---|---|---|---|
| Atlas 5eafb6e397f5b690323b2c1415b6230f519e7f8c | lib/map-style/src/main/kotlin/com/danemadsen/atlas/mapstyle/style-builder.kt (blob 2abacb6b2bc77f99dae6e5c63941a7773b727b08) | local PMTiles, glyph and sprite substitution; retain canonical verified lease, no arbitrary path or new store | pending |
| OSM Liberty cca1adefc6723ed2c6ce334fb8912920841daa48 | style.json (blob 58cbd7ce916b48f5c3ef62c37dfc6a1598373239) | road labels, typography, symbol placement; no mutation of immutable accepted candidate | pending |
| OpenMapTiles 6c11838d38030148832c039c2ea367274db86a87 | layers/poi/style.json (blob 5fa670da31215928745f24000fd3a90982956d02) | ranked POIs, icon/label offsets and local font availability; new candidate only with approval | pending |
| MapLibre RN 6941f96d1c7bc0e52847663d46935dc43e3ce2ab | examples/shared/src/examples/Camera/Fit.tsx (blob 63766ac5b18e259ae29dc963199e4381a5739037) | asymmetric camera padding, explicit follow and fit, renderer-independent intent | pending |
| MapLibre RN same pin | examples/shared/src/examples/FeatureState/SymbolLayerIcon.tsx (blob c2376c1e715c8f1b122551517ab386081f0cc03e) | stable feature IDs and source ownership; feature-state opacity instead of unsupported layout expressions; native hit fencing retained | pending |
| MapLibre Native c7506d6aff3800e946f89e1a51432fc22d1a6534 | exact file review outstanding | native lifecycle | pending |
| Meshtastic Android 66e722bb31ceaa414aa847677d9f61abbd76aca3 | exact file review outstanding | behaviour only, no GPL import | pending |
| MeshCore TEAM | repository/revision not yet verified | behaviour only, no protocol assumption | pending |
| BushMesh baseline | src/maps/ConvoyMap.tsx, src/convoy/ConvoyOperationalMap.tsx | existing raster, microphone, waypoints and radio ownership | existing |

Atlas MIT license and Liberty BSD code / CC-BY design and map credits inspected. Preserve notices and visible OpenStreetMap/OpenMapTiles attribution. No upstream code copied by this checkpoint; verify source-specific licences before adoption. Do not replace canonical regional store or Valhalla.

## Qualification
The branch-scoped foundation workflow uses existing Worker 2 native gates and exact artifact hashes, adds full application regression and BMNAV/restart checks. This is not final combined runtime qualification or APK approval. Worker 1 final workflow was still running at preflight; Worker 7 matrix includes historical candidate pins requiring refresh. No operational renderer, node GPS, route proposal transport or ordinary graph acquisition enabled here.

## Checkpoint 2 — source incorporation and local destination composition
Worker 3, 4 and 7 exact changed blobs incorporated; overlapping guard resolved to Worker 7's stronger accepted version. Worker 3's actual route session is supplied with Worker 4's live selectedPosition only; absent native port or graph readiness leaves routing disabled. Operational raster Map options selects map centre, existing settings navigation sheet mounts Worker 6 destination, position, preview and guidance components with canonical route actions and local waypoint store. Coordinate parsing is the accepted Worker 2 parser. Search bridge, native registration and graph provisioning are not yet implemented at this checkpoint. No direct upstream reuse claimed. Original vector gate remains closed. All source incorporation is unqualified until new workflow evidence. Historical Worker 7 candidate matrix must not be counted as combined proof.

## Checkpoint 3 — bundled search and native Valhalla bridge
The accepted search manifest 8255d1c073f6ad5fb526f5d66cfc42b1eabd0e5298a4dc994b78418a8678f152 and routing manifest e3cc1521a9641fbafa56541e661db49b56075b69479f0b342041b3e819760e5e (observed on Worker 2.1 accepted native run 47030580372) are the only centrally approved bundled assets. Native code checks exact manifest hash and delegates installation, validation and acquisition to the unchanged canonical regional store. No JS acquisition authority or arbitrary file paths. Integrated native build opt-in -PconvoyNativeRouting registers the exact accepted Worker 3 module/backend/lease, using the actual Valhalla library and canonical native graph lease. Normal builds retain the routing-disabled registrar. Fixture sources are excluded. Real native search is registered and fails closed if verified assets absent. The operational panel now queries the native store with debouncing and stale-result suppression. Native Android instrumentation checks actual bundled search and routing, graph identity, release and ordinary acquisition rejection. Combined app build/runtime, all ABI and alignment gates are pending. No physical or release approval, no vector activation. No upstream adaptation credited by this change beyond direct reuse of the accepted Valhalla sources, which is existing specialist functionality.

## Checkpoint 4 — actual upstream adaptations and combined correction
MapLibre React Native Camera/Fit.tsx pin 6941f96d1c7bc0e52847663d46935dc43e3ce2ab blob 63766ac5b18e259ae29dc963199e4381a5739037: independently adapted asymmetric ViewPadding to the existing raster projection in src/maps/routeCameraFit.ts and the real operational FRAME ROUTE NORTH UP action. No additional density conversion. No direct upstream code copied. OSM Liberty style.json pin cca1adefc6723ed2c6ce334fb8912920841daa48 blob 58cbd7ce916b48f5c3ef62c37dfc6a1598373239: independently adapted paired casing/fill layering from road_trunk_primary_casing and related road layers to the actual raster route overlay, using BushMesh colors and geometry; no map style/asset changed. Atlas poi-selection.kt inspected at approved pin, blob dec31d438b771d9b5de30768ab82e2caebc0921e: native symbol hit test remains vector-gated, no synthetic hits. OpenMapTiles geographic symbol reuse remains pending. Route progress summary mounted in existing map caption; explicit start returns to map. Checkpoint 2 actual regression 1005/1005 passed; TypeScript fixture missing duration field and Worker 7 probe Jest globals caused lint errors. Correct fixture to represent unknown duration and declare Jest environments; assertions unchanged. Accepted guard blob pinned; 28 original mutation controls executed on a disposable worktree of the actual integrated HEAD, independent probes run against integrated source instead of historical candidate references. Native ABI and runtime gates remain pending.
