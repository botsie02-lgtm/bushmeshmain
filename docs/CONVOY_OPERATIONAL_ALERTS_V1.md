# Convoy operational alerts V1 — specialist handoff

Base: 685f5514d16f6c062188a26c9a850993226719b4
Branch: feature/convoy-operational-alerts-v1

## Implemented
- Incoming notices are admitted from existing Radio history only for the selected verified conversation binding (radio, configuration generation and channel). Local observation is not sender authentication. No restored-history replay, unrelated-channel notices, or new transport/storage.
- Dismiss or open the exact associated chat. Duration 4/8/15 seconds, default 8. Bounded deduplication and one notice per duration; history remains available.
- Confirmed Regroup, Hazard, Stop and Assistance plain-text requests reuse the existing guarded voice submission path. Minimum 15-second interval; no automatic retries or emergency dispatch.
- Existing Radio read-aloud preference, per-chat policy and native speech bridge remain authoritative. Convoy admission tickets are invalidated by scope, visibility and microphone capture; unrelated ordinary speech and legacy unverified critical speech are suppressed while the map owns the policy.
- On-demand position status and optional verified operational overview. Existing map controls, settings, map catalog and dictation path remain in place.

## Tracking and formation integration contract
Supply OperationalMapControls.verifiedOperationalInput from the canonical security/telemetry owner, never from UI state or legacy radio contacts. VerifiedOperationalInput contains the current VerifiedTelemetryRoster, VerifiedTelemetryProjection, matching projectionRosterRevision, genuine AndroidTelemetryFix and explicit ConvoyFormationPlan. Refresh the projection within ten seconds; withdraw immediately on membership, epoch, roster, identity or active-convoy invalidation. The optional onChangeFormationGapThresholds callback must use the existing formation owner/persistence, and publish the resulting plan. Do not create separate state or transport. The UI offers the existing 300/600, 600/1000 and 1000/1800 metre threshold presets when that callback is supplied.

The adapter rejects mismatched/future/stale projections, invalid coordinates, unrecognised members and unavailable quality. It uses existing freshness, formation and gap functions; only current fixes with known acceptable accuracy can contribute to separation, and warning thresholds use a conservative distance estimate after subtracting both accuracy radii. Authenticated contact status reflects received updates rather than physical reachability. Current protocol projection omits remote accuracy; current production composition lacks a verified roster binding. Therefore the production status is explicitly unavailable and authenticated separation warnings are NOT enabled. No authenticated command/recovery alert path is claimed. Legacy link-trend/recovery inputs must not be promoted to trusted operational alerts. Tracking specialist integration and review remain required.

## Qualification procedure (not yet executed)
1. Run full inherited usability qualification: Jest, TypeScript, lint, simulator, map integrity, Android debug/release/JVM/instrumentation and existing APK provenance checks. Do not weaken gates or publish an unqualified APK as accepted.
2. Park two vehicles/phones and connect real MeshCore radios. Select chat A, send from second radio, confirm correct body/chat/reception time, explicit unverified sender, dismissal and exact conversation navigation. Verify chat B and reused channel slot/configuration generation never open/notify in A. Restore history/restart and check no replay. Exercise 4/8/15 seconds and burst/duplicate suppression; all messages remain in history.
3. Enable/disable existing offline read-aloud and per-chat mute. During a new incoming message, start dictation; ordinary playback must stop before recognition. Test silence/second tap automatic submit exactly once, cancellation, settings, background/resume, radio change and speech failures. Unrelated or legacy unverified critical speech must not interrupt Convoy.
4. Confirm/cancel each quick request; test double tap, 15-second throttling, loss of radio and uncertain acceptance without retry. Verify actual received text and local encrypted history. No dispatch or guaranteed delivery.
5. Verify map controls, cogwheel, offline map assets/imports, GPS/map settings, keyboard and Radio history. Test small screens, landscape, maximum supported font size, airplane mode with Bluetooth enabled.
6. Once canonical tracking is integrated, use genuine authenticated member updates and valid GPS quality, set explicit formation, persist thresholds, move apart safely, stop updates, restore contact, revoke a member, change epoch and switch convoys. Inspect current/recent/stale/lost/missing and contact status; ensure no stale, unauthenticated or unknown-accuracy gap warning. Review native alert throttling and recovery incident integration separately.

Tests authored, but application, CI and physical qualification are not established by this document. No production activation or merge approval.
