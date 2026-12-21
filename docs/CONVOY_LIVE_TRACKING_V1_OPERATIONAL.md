# Operational private-channel vehicle tracking V1

Base: 685f5514d16f6c062188a26c9a850993226719b4.
Continued checkpoint: 54512e3f3b4fc700e5db16861c6f036a28ac147f.
Source implementation candidate; qualification and physical acceptance are independent gates.

## Use

On Convoy, open the settings cog and GPS & tracking. Start the existing
native Android GPS provider if necessary; refresh tracking conversations,
select a private Radio conversation, enter a short vehicle label, choose a
colour and 60/120/180-second minimum cadence. Explicitly confirm the
privately shared key and coordinate disclosure, then start. Wait for a
valid local observation boundary if the catalogue was just refreshed.
The operational map displays unverified vehicles without enabling Radio
diagnostics. Map options list received claims, age, accuracy, speed,
heading and straight-line distance where available. Select a vehicle to
follow recent claims or frame recent channel vehicles. Neither is a
navigation route or proof of membership. Stop from the visible map control
or settings. Stop/background/unmount/disconnection/scope invalidation
requires explicit new consent. Tracking is never restored on restart.
Vehicle name, colour and cadence are session UI preferences, not durable
identity or membership attributes.

## Transport and privacy

- Use existing Android GPS source identity, not simulated positions.
- Exact local radio identity, protected configuration ID, incarnation,
  connection epoch and queue-empty evidence revision; check firmware
  configuration before sharing and each transmission. Reject zero keys,
  the MeshCore built-in public key, Public and hashtag channel names.
  Reference: https://docs.meshcore.io/companion_protocol/ .
- This rejects known public configurations; a user can still reuse an
  arbitrarily published key under a different name. The private-key consent
  is a necessary human assertion, not proof of confidentiality.
- Receive only locally associated, post-consent durable inbox observations
  matching the captured scope. This does not prove original key generation
  or transmitting identity. The same scoped controls replace the previous
  redacted-slot-only diagnostic UI. No new BLE or GPS owner.
- BMFL2 extends BMFL1 with bounded sender-claimed colour and optional
  accuracy/speed/heading. Decode BMFL1 as an unverified claim too. The
  existing MeshCore radio label prefix is treated as unauthenticated text.
- Routine command admission checks existing serialized native or JS
  command queue idle state, checks protected configuration and scope,
  and rechecks waiting work, consent and GPS freshness after transport
  readiness before the actual send. Never enqueue routine sends behind
  existing ordinary work; a newly waiting ordinary command preempts an
  unsent position. Commands already admitted to native/GATT/firmware
  cannot be recalled. This is host-command priority, not a guarantee about
  remote RF congestion, firmware queue scheduling or duty-cycle compliance.
- Movement (speed >= 8 km/h or displacement >= max(50 m, combined
  reported horizontal accuracy)) allows selected minimum cadence.
  Stationary or accuracy > 50 m waits at least 180 s. GPS fixes older than
  30 s, future beyond 5 s or accuracy > 100 m are suppressed. Rolling cap:
  six attempts per ten minutes and estimated 15 seconds airtime per ten
  minutes, with existing framing-overhead estimate. After the first two
  attempts, the sender spaces the remaining attempts over the rolling
  window. With a 60 s minimum, a moving vehicle can report at 0 s
  and 60 s, then roughly every 100–110 s under ideal conditions.
  GPS quality, other radio traffic and airtime can delay updates.
  The process-wide
  ledger survives stop/reconsent, not process death. A clock rollback
  cannot clear outstanding reservations. Failed/uncertain attempts
  consume allowance; never retry the same fix automatically.
- Bounded 20 remote sessions, reject wrong channel, duplicates, reordered
  sequence/timestamp and >90-second packet age. Recent up to 120 s;
  stale after 120 s; lost after 360 s; last-known retention up to 900 s.
  Every threshold is based on receiver time and unverified sample claims;
  sender clock and label can be spoofed by any channel-key holder.
- Remote positions and field-only camera follow/frame are in-memory.
  When a followed vehicle goes stale, the map holds the last known
  point and displays “Follow paused”. A fresh update for the same
  session resumes follow. A lost or removed vehicle clears follow.
  Select it again to resume if it reappears.
  Ordinary encrypted Radio history may retain incoming coordinate text.
  Local command acceptance is not peer receipt.

## Authenticated membership

Inspected membership specialist commit
683f917a5d69caa9665d9c58437f02f8bb4fd8e9 and its exported
src/convoy/membership/operationalRoster.ts. observeOperationalRoster
returns OperationalRosterObservation with telemetryAuthority: 'unavailable'.
It does not provide authenticated protocol source-node binding,
signed remote role-chain proof, durable protocol counters, or actual
protected airtime reservation. VerifiedConvoyTelemetry remains unmounted.
No Security v2 or W1 activation and no public contacts in authorized roster.

## Shared-file integration notes

Review src/meshcore/meshcoreInboundInbox.ts, serialTaskQueue.ts,
NativeMeshCoreSession.ts, MeshCoreClient.ts;
src/radio/AppRadioConnectionService.ts and
chatManagement/InboundConversationBoundary.ts;
src/convoy/ConvoyOperationalMap.tsx; src/maps/ConvoyMap.tsx and
fieldChannelPositionAdapter.ts. Existing map archives, package identity,
signing settings, Radio composer and dictation implementation are unchanged.
The source changes do not establish physical regression acceptance.

## Qualification

Dedicated workflow .github/workflows/convoy-live-tracking-v1.yml:
copy of the physically accepted operational usability workflow, with only
branch/name/concurrency/publication naming changed. Reuses the exact
three accepted Australian map archives from run 46351522554 and retains
all existing application, map, Android compilation, native JVM, release
and isolated instrumentation, package/signature/checksum and conditional
publication gates. New/updated tests exercise wire metadata, two-node
loss/reorder/duplicates, bounded claims, congestion and process ledger,
scoped UI consent and invalidation, queue admission, and map rendering.
Do not approve a build until the exact source SHA workflow succeeds and
the actual APK SHA256SUMS is retrieved. Physical two-phone/two-radio GPS
exchange is separate and cannot be inferred from tests or a radio ACK.

Use the existing physical procedure in CONVOY_LIVE_TRACKING_V1_CHECKPOINT.md.
Both phones must have genuine fresh Android GPS, compatible MeshCore radios,
a deliberately provisioned privately shared random key, and mobile data/Wi-Fi
disabled with Bluetooth enabled. Confirm opposite-phone marker updates both
directions and compare local GPS values; test motion, stationary pacing,
normal Radio typing and microphone traffic, stop, disconnect, invalidation,
GPS loss and restart. Confirm wrong-channel claims do not appear and that
unverified vehicle markers do not establish membership. Record build/run ID,
APK checksum, handset/radio/firmware details and actual outcomes. Preserve
the physically accepted installer until a new candidate qualifies.

For a pacing check, use a passenger to operate the app. Record the
receive times for a moving sender on the 60 s setting for 20 minutes.
Compare the sender's attempts with the receiver's observations so radio
loss can be distinguished from a pause in transmission. With a 180 s
interval, check that follow pauses after 120 s and resumes on a fresh
report. Then keep the sender offline for over six minutes. Confirm
that follow clears and stays off when reports resume.
