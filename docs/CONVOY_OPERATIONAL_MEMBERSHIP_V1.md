# Operational convoy membership V1 — partial implementation, activation blocked

Base: 685f5514d16f6c062188a26c9a850993226719b4. This branch does not activate Security v2 or W1.

## Implemented

* Security v1 membership service validates request age at approval (including retries), not just at ingress or in the UI. Ten-minute expiry is exclusive and future skew is capped at five seconds.
* observeOperationalRoster uses the existing membership service and protected identity reader, rechecks membership epoch and local identity, rejects duplicate IDs/missing local member and fails closed on invalidation or failed reads. The enrolment UI uses this read-only observation.
* Convoy selection explains that leaving the active selection is local deactivation, not cryptographic revocation. A distinct private-channel travel group entry opens the existing Radio chat UI for its existing protected chat creation/invitation workflow. It does not create any authenticated membership.
* Focused Jest cases accompany the changes. Execution/CI and physical acceptance require actual evidence.

## Exact activation blockers

App.tsx mounts ActiveOperationalConvoyProvider without a directory; the default unavailableConvoyDirectory cannot authorize any membership. AppShell mounts ConnectedConvoyEnrolment without service/identity/authenticated transport. The protected membership store requires a production SecureSecretStore with atomic durable replacement. The native selection adapter expects BushMeshActiveConvoyStore; availability/durability on device has not been qualified here.

Security v1 createGroup can include already trusted founding peers; wrapEnrolmentForMember only works for peers already in the group. ApproveJoinRequest records approved-awaiting-security. It cannot add an incremental member. Existing enrolmentV3 compatibility explicitly disables execution. Required independent review: atomic add-member and expected-epoch CAS, anchored revocable owner/admin role credentials, authenticated install acknowledgement, durable epoch high-water and distribution reconciliation, production authenticated control transport. A local Security v1 admin grant is not a portable signed role credential. Local removal rotates the key; it does not prove remaining recipients installed the new epoch. Neither PSK nor channel invitations establish these properties. No new QR or vehicle-profile contract is activated.

## Tracking specialist handoff

Use the exported observeOperationalRoster and OperationalRosterObservation only as a protected membership observation; resolve for each operation and discard on service/security/selection invalidation. Do not reinterpret members as VerifiedTelemetryRoster: no authenticated mapping from protocol node/convoy IDs to pinned Security identities, signed remote role chain, or verified transport/sequence/airtime adapter is supplied. The observation explicitly returns telemetryAuthority: unavailable. Existing VerifiedTelemetryAuthority and contracts remain unchanged. Carrier-based field location sharing must stay explicitly unauthenticated and separate from the authorized roster. No direct specialist approval or coordination is claimed.

## Qualification procedure

1. Run npm ci, npm test -- --runInBand, npx tsc --noEmit, npm run lint; run existing Android qualification workflow on this exact branch SHA. Record exact results, not just a queued run.
2. On two Android phones and two MeshCore radios, verify existing offline maps, import, settings, GPS recenter, microphone auto-send and Radio history/keyboard. Open Convoy management; verify private-channel entry opens existing Radio conversations. Use the existing protected chat invitation flow; check invalid invite handling and correct radio delivery. Verify no authenticated roster or permissions appear on either phone solely from channel access.
3. In isolated approved Security v1 harness, create trusted founding group; inspect member identity, epoch, role and current key proof. Test invalid/untrusted direct invitation/request, mismatched identities, replay, expired and future-dated approval, unauthorized member approval/removal, and protected state restoration. Verify approvals remain pending security; test local revocation and rekey obligations, never report global revocation until remaining peers install new epoch.
4. Inject invalidation during roster read, change local identity or group epoch, revoke local member, and simulate read failure. Expect no roster. Restart with stale/invalid selection; verify live directory revalidation before authorization.
5. Genuine two-device incremental authenticated enrolment, role delegation, durable epoch installation and end-to-end revocation remain blocked until reviewed production Security requirements are satisfied. Do not mark these as passing or enable verified telemetry.

## Scope limits

No physical Android test has been run for these changes here. No new crypto, key store, transport, Security v2 activation, W1 activation, new QR scheme, vehicle profile, or durable native membership/selection integration. Existing map and Radio code paths are not changed; the shell adds only a distinct navigation entry and explanatory text.
