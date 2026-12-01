# Convoy complete V1 — integration candidate

Exact common baseline: `685f5514d16f6c062188a26c9a850993226719b4`.
Four qualified source commits are direct parents of merge `97dee43a7741e267d506884c2884866f4d2ef1c8` (membership, tracking, alerts, navigation in that order after the common baseline). See the dedicated workflow's WORKER-SOURCES file for immutable SHAs.

The shared shell preserves exact conversation navigation and private travel-group routing. The device preference codec combines microphone, map, overlay duration, travel-group and local profile fields. The operational map includes tracking positions, verified-overview controls, quick messages, incoming overlay, and navigation overlays. Both sets of map-rendering regressions are retained.

Tracking offers the exact locally selected private travel group only after catalogue resolution. It requires manual destination selection, fresh consent and native GPS; the saved callsign and colour use the common device profile. Microphone destination is independent. Position frames are excluded from ordinary overlay and speech admission without deleting history. Shared GPS is not stopped by stopping tracking or named trip recording.

This candidate is not physically accepted. Dedicated qualification copies the strongest specialist workflow, including the corrected fresh native logcat trip benchmark. Existing specialist workflows are retained unchanged. Only the dedicated publish job may approve a combined field-test APK, after all its mandatory jobs and successful general CI for the exact same SHA. Do not interpret a signed build input as approved or field-test qualification as physical acceptance.

## Optional High Country terrain

Download [artifact 15444510039](https://github.com/botsie02-lgtm/bushmeshmain/actions/runs/46554746601/artifacts/15444510039). Extract the manifest, MBTiles, provenance and licences. Independently verify the 374870016-byte MBTiles SHA-256:
`605e6f4b76b0f92cd1eb2388cbe68ee9bad1ad3b78c101492ca6b7fda3e91df2`.
In Convoy settings > Offline maps, expand the operator-reviewed manifest provisioner, paste the supplied manifest and independent checksum, confirm review and register. Select the terrain entry and IMPORT FILE; choose the MBTiles. Wait for exact size and hash validation. Select the installed terrain map. Keep the accepted national/regional archives. Optional terrain is not bundled and not yet physically accepted. Preserve attribution: OpenStreetMap contributors, ODbL; Geoscience Australia, CC BY 4.0; Natural Earth, public domain.
Road graph research [artifact 15443560380](https://github.com/botsie02-lgtm/bushmeshmain/actions/runs/46554902064/artifacts/15443560380) is Linux-only; no Android road following.

## General CI map provisioning repair

Previous general CI run 46563686242, Android job 142357343572, failed at `:app:verifyAustralianMapAssets` because it had not staged the accepted archives. General CI now downloads the same pinned successful source run 46351522554, independently verifies all three fixed digests, byte counts, SQLite integrity, raster decoding and regional manifests, stages only the national archive and manifests, and verifies the embedded release bytes. The existing Gradle integrity gate remains mandatory. Wave 5 APK publication is restricted to the exact Wave 5 staging ref. General CI on this Convoy branch builds the same isolated package variant for validation but publishes no legacy APK; the dedicated job alone publishes the approved combined field-test artifact and records exact-SHA general CI provenance.

## Combined waypoint UI qualification repair

Dedicated UI job 142365629759 failed on the visible-only lookup of SAVE MAP CENTRE AS WAYPOINT. Original diagnostics artifact 15448775889 screenshot confirms that the quick Radio controls and expanded operational status occupied the entire bounded map-options viewport. Move waypoint actions first and use independently expandable accessible secondary panels. Keep all quick confirmation, history, identity and tracking guards. The Android test now searches the visible scroll container using bounded accessibility actions (not map swipes), verifies both primary buttons without scrolling, expands/collapses secondary panels, creates a real local waypoint offline, selects direct-to guidance and verifies GPS remains denied, then confirms the previous waypoint survived a separate process restart at 1.30 font scale and creates another. The native store contract and schema remain unchanged. Both proof markers and screenshots are mandatory on the combined qualification path.
