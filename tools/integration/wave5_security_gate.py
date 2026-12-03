#!/usr/bin/env python3
"""Static pre-activation checks; not a proof of security or RF correctness."""
from pathlib import Path
import wave4_security_gate

ROOT = Path(__file__).resolve().parents[2]
def read(p):
    return (ROOT / p).read_text(encoding="utf-8")

wave4_security_gate.verify(ROOT)
assert not (ROOT / "src/security/v2").exists(), "Unapproved Security v2 in staging"
assert not (ROOT / "android/securityw1research").exists(), "W1 research in operational tree"
assert not (ROOT / "android/app/src/main/java/com/bushmeshmain/securityv2").exists()
assert not (ROOT / "src/security/platform/androidProductionSecurity.ts").exists()
assert "disabled-pending-security-membership-and-node-binding" in read("src/convoy/fieldLocation/verifiedBoundary.ts")
shell = read("src/app/shell/AppShell.tsx")
assert "authorisedMembers={NO_AUTHORISED_MAP_MEMBER_POSITIONS}" in shell
assert "showChannelFieldTest" in shell
assert "const NO_AUTHORISED_MAP_MEMBER_POSITIONS: readonly ConvoyMapMember[] = [];" in shell
map_screen = read("src/screens/MapScreen.tsx")
assert "showChannelFieldTest = false" in map_screen
assert "fieldChannelPositions={fieldChannelPositions}" in map_screen
assert "authorisedMembers={authorisedMembers}" in map_screen
panel = read("src/convoy/fieldLocation/ConnectedChannelFieldLocation.tsx")
# The accepted operational-usability baseline moved the complete consent
# implementation into the shared operational hook. Keep the legacy check
# for the legacy implementation; validate the actual delegated boundary
# when the wrapper imports that hook. Neither path permits auto disclosure.
assert "onPositions([])" in panel
assert "startNativeGps(" not in panel and "VerifiedConvoyTelemetry" not in panel
if "useOperationalFieldTracking" in panel:
    assert "const tracking = useOperationalFieldTracking(management, !management.busy && !management.radioBusy)" in panel
    assert "return tracking.panel" in panel and "onPositions(tracking.positions)" in panel
    assert "ChannelFieldLocationSession" not in panel
    tracking = read("src/convoy/fieldLocation/useOperationalFieldTracking.tsx")
    assert "const [consent, setConsent] = useState(false)" in tracking
    assert "const canStart = profileReady && !!selected && consent && gpsReady" in tracking
    assert "if (!canStart || !selected || running.current || AppState.currentState !== 'active') return" in tracking
    assert "privacyWarningAccepted: true" in tracking
    assert "onPress={() => setConsent(v => !v)}" in tracking
    assert 'label="Start unverified tracking" disabled={!canStart} onPress={() => {void start();}}' in tracking
    assert tracking.count("void start()") == 1
    assert "record?.session.dispose()" in tracking
    assert "setSnapshot(null); setConsent(false)" in tracking
    assert "if (state !== 'active') stop(" in tracking and "sub.remove(); stop('')" in tracking
    assert "verifyFieldLocationCredential(config)" in tracking
    assert "captureFieldLocationScope(config.id)" in tracking
    assert "scope.incarnation !== incarnation" in tracking
    assert "live.current.management.sessionEpoch === epoch" in tracking
    assert "live.current.location?.nativeSource === true && live.current.location?.providerLabel === 'Android GPS'" in tracking
    assert "isFieldLocationScopeCurrent(scope)" in tracking
    # Exact, complete executable predicate, including its call site and AND
    # composition; never accept individual numeric prefixes or decoy tokens.
    expected_port = """      const port = createScopedFieldLocationPort(scope, Date.now(), current, () => live.current.messagingIdle && live.current.ordinaryIdleNow(), () => {
        const gps = live.current.location;
        return gps?.nativeSource === true && gps.providerLabel === 'Android GPS' &&
          (gps.status === 'tracking' || gps.status === 'tracking-no-link') &&
          !!gps.latestFix && gps.latestFix.accuracyMeters != null && gps.latestFix.accuracyMeters >= 0 &&
          gps.latestFix.accuracyMeters <= 100 && Date.now() - gps.latestFix.timestampMs <= 30_000 &&
          gps.latestFix.timestampMs <= Date.now() + 5_000;
      });"""
    expected_display = """  const fixAvailable = gpsReady && !!fix && Number.isFinite(fix.timestampMs) &&
    Date.now() - fix.timestampMs <= 30_000 && fix.timestampMs <= Date.now() + 5_000 &&
    fix.accuracyMeters != null && Number.isFinite(fix.accuracyMeters) && fix.accuracyMeters >= 0 && fix.accuracyMeters <= 100;"""
    assert tracking.count(expected_port) == 1, "GPS eligibility predicate changed"
    assert tracking.count(expected_display) == 1, "GPS availability predicate changed"
    # Fail closed on comment/string decoys, shadowing, early returns, alternate
    # callbacks, or other changes outside these exact blocks. This intentionally
    # requires central review of any future delegated-hook source change.
    # Git blob identity is an exact reviewed-source pin, not authentication.
    import hashlib
    tracking_bytes = (ROOT / "src/convoy/fieldLocation/useOperationalFieldTracking.tsx").read_bytes()
    blob = b"blob " + str(len(tracking_bytes)).encode("ascii") + b"\0" + tracking_bytes
    assert hashlib.sha1(blob).hexdigest() == "a937b81885dda35bf6b86ee2b176e75c8e37eb59", "Delegated tracking hook changed: central security review required"
    assert "snapshot?.sharingEnabled ? projectExplicitChannelMarkers" in tracking
    assert "VerifiedConvoyTelemetry" not in tracking
    # The hook may offer the existing explicit Android GPS start button, not
    # automatically acquire GPS during mounting, consent or session startup.
    assert tracking.count("startNativeGps(") == 1
    assert "onPress={() => {void location?.startNativeGps().catch(() => undefined);}}" in tracking
else:
    assert "useState(false)" in panel and "privacyWarningAccepted: true" in panel
    assert "if (!consent || running.current" in panel and "AppState.currentState !== 'active'" in panel
    assert "prior?.session.dispose()" in panel
location = read("src/state/LocationSessionContext.tsx")
assert "LEGACY_AUTOMATIC_LOCATION_DISCLOSURE_ALLOWED: boolean = false" in location
assert location.count("if (!LEGACY_AUTOMATIC_LOCATION_DISCLOSURE_ALLOWED)") == 2
print("Wave 5 static guard PASS: disabled security, empty verified roster, opt-in diagnostics, legacy auto-disclosure blocked.")
