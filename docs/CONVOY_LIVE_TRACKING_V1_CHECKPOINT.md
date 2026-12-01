# Operational live convoy tracking V1 — partial implementation checkpoint

Base: `685f5514d16f6c062188a26c9a850993226719b4`.

## Implemented in this checkpoint

- Add a distinct confirmed inbox observation subscription after successful
  consumption. Existing raw observers and durable history consumer remain.
- Capture local private-configured radio identity, exact configuration ID,
  catalogue incarnation, chat-session epoch and queue evidence revision.
- Match only post-consent, locally associated observations on that exact
  channel. Revalidate the captured scope before receive and send.
- Add a scoped adapter for the existing ChannelFieldLocationSession and
  canonical sendVerifiedChat path; re-read protected catalogue and firmware
  before sending. Caller must provide synchronously revocable consent and
  messaging-idle guard. Inbound pending work and busy radio defer submission.
- No new radio owner, raw send protocol or identity system.
- The adapter is deliberately not mounted yet. Existing optional diagnostic
  path is unchanged. No operational tracking, verified membership or
  background tracking is activated by this checkpoint.

Nonzero configured key is not proof of a confidential key. Before activating
the adapter, reject default/public credentials using actual firmware readback,
require confirmation of a privately shared key, and verify queue-level
ordinary-message priority. Current busy guards are not queue arbitration.
A post-empty observation is local receiver context, not cryptographic
sender identity or original key-generation proof. Unverified peers can spoof
labels, sessions and coordinates.

## Membership specialist handoff (contract proposal; not acknowledged)

Use the existing VerifiedTelemetryAuthority from
src/convoy/verifiedTelemetry/contracts.ts. The membership specialist owns
resolveActiveRoster and subscribeInvalidations. Supply current protected
group ID and epoch, active convoy ID, pinned fingerprints, independently
authenticated node-ID bindings, local identity and a revision invalidated by
any trust, membership, authority, node-binding or epoch change. Return null
if any gate fails. Never derive membership from MeshCore contacts or a PSK.
No Security v2/W1 activation. Durable sequence/message IDs, replay checks,
actual airtime/transport reservations and protected ingress remain additional
mandatory activation gates. See WAVE4_VERIFIED_TELEMETRY_ADAPTER_GATES.md.

## Outstanding implementation

- Operational settings and owner-lifetime session integration (OFF by default;
  foreground consent; stop on invalidation); visible indicator and immediate stop.
- Versioned optional accuracy, speed, heading and vehicle colour payload,
  adaptive movement cadence, persistent rate/airtime policy and fair queue
  arbitration, bounded replay/session retention, fresh/stale/last-known UI.
- Dedicated unverified map overlay and explicit camera selection/framing
  distinct from authenticated roster. Do not project public contacts as vehicles.
- Real GPS quality/recovery, disconnection/restart, adversarial and multi-node
  test coverage. This branch does not yet qualify as operational tracking.
- Run all application and isolated Android gates; retain map archives,
  package identity and signing settings. No APK approved here.

## Physical acceptance procedure (only after candidate implementation and CI)

Use two compatible Android phones and two separately owned MeshCore radios.
Install the same qualified isolated APK on both after recording SHA-256,
source SHA and build/run IDs. Do not replace the accepted baseline until
qualified; retain the known-good installer. Use a newly provisioned,
non-public private channel with the same key on both radios; channel slot
numbers need not match. Verify radio modem compatibility and normal
two-way messaging before enabling tracking. Do not rely on a public channel
or a simulated location provider. Use separate consenting operators in
safe locations; do not interact with phones while driving.

1. With mobile data and Wi-Fi disabled, keep Bluetooth enabled. Verify
   offline maps, imported archives, GPS recenter, settings, keyboard,
   history and automatic microphone sending. Verify sharing is OFF on both.
2. Start genuine Android GPS, obtain a fresh fix and explicitly select the
   private configuration on each phone. Confirm warning and start sharing
   on A only. Verify no unsolicited transmission by B; then separately
   consent and start B. Confirm markers are labelled unverified.
3. Move each phone a known safe distance outdoors. Compare received
   coordinates, fix age, uncertainty and available speed/heading with
   local GPS; record received observations on the opposite phone, not
   local queue acceptance. Confirm both directions independently.
4. Test selectable cadence, stationary suppression, ordinary typed and
   microphone messages during tracking, and high-airtime settings.
   Routine tracking must yield rather than flood or retry uncertain sends.
5. Test packet loss and radio range loss: stale/last-known marker must
   never look live. Reconnect and verify explicit re-consent policy.
   Disable GPS and confirm no old fix is transmitted as new.
6. Change radio, channel, key and catalogue incarnation in controlled
   test cases; reject wrong-scope traffic and clear invalid markers.
   Check duplicates, delay and reordering using deterministic harness;
   spoofed channel claims must never become authenticated membership.
7. Stop A and verify no new commands after the stop boundary; in-flight
   commands may already be submitted. Background, navigate away and
   restart; verify no automatic sharing without new consent.
8. Verify follow/frame separately from authenticated camera/roster;
   test expiry, GPS loss and preserved offline map interaction.

Record phone models, Android versions, radio hardware/firmware, source
SHA, APK checksum, modem settings, actual timestamps and each outcome.
Avoid sharing real coordinate logs or channel credentials in reports.
Do not claim safety/navigation suitability or guaranteed peer delivery.
