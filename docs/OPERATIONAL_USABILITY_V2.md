# Operational usability V2

Base: 253f59ee748f557070cae108b4885eab4546cba0 (physical 15/17; Device entry and waypoint persistence unconfirmed).

Convoy unmounts on tab changes; the radio connection service is application-scoped. Reuse only memory-only catalogue evidence scoped to the verified radio identity and epoch. Share concurrent enumerations and invalidate on channel mutations or readback mismatch. This explains transient validation, not proof of physical BLE disconnect. Existing protected firmware readback and durable identity checks remain required before transmission.

Voice uses the existing native speech APIs; microphone tests never transmit. GPS switch invokes the existing explicit location-session start/stop, with actual Android location and permission settings. GPS sharing still requires separate private-channel consent. Existing offline map engine/assets, keyboard tests and qualification remain. Exact-SHA CI and physical retest required.

Known limitations: local GPS switch is session state, not a new auto-start preference. Hardware and actual radio replacement must be physically retested. Settings presentation improvements are incremental, not a replacement settings architecture.

Both CI branch filters and Android/approved-artifact job conditions explicitly include this branch. A connection-only checkpoint passed 926 Jest tests, then failed TypeScript because the history status model cannot represent Connecting. The operational presentation now reads connection-service status. This is not physical Bluetooth evidence.
