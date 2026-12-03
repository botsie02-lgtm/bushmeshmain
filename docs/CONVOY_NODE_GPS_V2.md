# Vehicle node GPS V2 — isolated diagnostic checkpoint

Base: `e9352dacd6c2c60e64bd59ce96048cdf7afb3e3b`. Firmware source reference: meshcore-dev/MeshCore `75b04ef06def54b348400cb1b138afb6749ffd4f`. No firmware upgrade authorized.

## Scope
Canonical additive Android position projection; existing GPS/trip/sharing logic remains in place. Node navigation, automatic node preference and node-based sharing disabled. Native Android-owned companion connection only; JS-GATT path deferred pending privacy/framing qualification. No automatic polling. No protocol version change (device query remains version 3). v14+ advertised firmware only for the exact allowlisted gps diag command; compatibility still requires physical verification.

## Physical procedure
Connect the actual vehicle node via normal Background Radio. Device > GPS settings > Advanced GPS settings > Vehicle node GPS diagnostics (where diagnostics are shown). Record physical board/revision, GNSS module and firmware release/build separately. Tap Read GPS settings, then Read receiver diagnostics, then Read local GPS telemetry, then Read receiver diagnostics. Repeat individual reads only while Radio is idle. Export redacted reports. If a probe times out or fails, diagnostic commands may remain blocked for this session; reconnect normally (do not retry automatically). If GPS is disabled, stop and report; no settings changes authorized. No commands remotely query another radio.

With a passenger or while stationary between stops, compare reports outdoors at rest, after movement, after temporary satellite loss, after recovery, after BLE disconnect/reconnect, and after a separately authorized ordinary node restart. Compare against independent Android GPS; capture controlled movement distances/reference error separately without personal precise coordinates in shared reports. Do not turn off Bluetooth. Verify Radio traffic remains usable. Repeat for a sustained session. The report retains reception timing, response size, cache-change boolean and receiver-reported fix age/status, but not precise coordinates, public keys, credentials, PINs or raw CLI text. A new response or change in cached coordinates is not proof of new acquisition.

## Limitations
Stock firmware queries cached GPS coordinates when GPS is active; validity and age from gps diag describe a separate internal observation. No atomic linkage, request nonce, acquisition sequence or accuracy is established. Diagnostic data cannot enter navigation or sharing. Timeout/malformed replies remain diagnostic-only; a native frame response is correlated by expected type and local prefix, not cryptographically authenticated. Actual hardware model, firmware, response capability, latency and GNSS behaviour unknown. No claim of trustworthy live node GPS. Future firmware extension should provide a versioned atomic position snapshot containing fix sequence, boot/session ID, validity, acquisition time or conservative age, coordinates, nullable accuracy/motion and explicit units. No opcode allocated; no flashing.

## Qualification
Run nodeGpsV2.test.ts and existing application suite, TypeScript and lint. Build only using accepted existing map/source verification workflow. Source-only checks do not substitute for physical hardware acceptance.
