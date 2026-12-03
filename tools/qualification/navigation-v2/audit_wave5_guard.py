"""Source-equivalence check in disposable candidate and baseline checkouts."""
import pathlib
import subprocess
import sys
import json
import hashlib
from check_artifacts import require
baseline,candidate=map(pathlib.Path,sys.argv[1:3])
guard="tools/integration/wave5_security_gate.py"
panel="src/convoy/fieldLocation/ConnectedChannelFieldLocation.tsx"
hook="src/convoy/fieldLocation/useOperationalFieldTracking.tsx"
old=(baseline/guard).read_text()
worker_guard=(candidate/guard).read_text()
corrected=pathlib.Path(__file__).resolve().parents[2]/"integration"/"wave5_security_gate.py"
new=corrected.read_text()
# Only the delegated panel inspection block may differ.
start='panel = read("src/convoy/fieldLocation/ConnectedChannelFieldLocation.tsx")'
end='location = read("src/state/LocationSessionContext.tsx")'
require(old.split(start)[0]==new.split(start)[0] and old.split(end)[1]==new.split(end)[1],"non-panel security guard changed")
files=[panel,hook,"tools/integration/wave4_security_gate.py","src/convoy/fieldLocation/verifiedBoundary.ts","src/app/shell/AppShell.tsx","src/screens/MapScreen.tsx"]
for f in files:
    require((baseline/f).read_bytes()==(candidate/f).read_bytes(),"shared protected file changed: "+f)
for condition in ('assert "useState(false)" in panel and "privacyWarningAccepted: true" in panel',
                  'assert "if (!consent || running.current" in panel and "AppState.currentState !== \'active\'" in panel',
                  'assert "prior?.session.dispose()" in panel',
                  'assert "onPositions([])" in panel',
                  'assert "startNativeGps(" not in panel and "VerifiedConvoyTelemetry" not in panel'):
    require(condition in new,"legacy guard missing "+condition)
def run(root):
    # Execute the exact proposed guard on each disposable checkout; restore
    # the original tracked guard even when the check fails.
    target=root/guard
    original=target.read_bytes()
    try:
        target.write_bytes(corrected.read_bytes())
        return subprocess.run([sys.executable,guard],cwd=root,capture_output=True,text=True)
    finally:
        target.write_bytes(original)
for line in worker_guard.splitlines():
    if line.startswith("    assert ") and not any(s in line for s in ("gps.latestFix.timestampMs <=", "Date.now() - gps.latestFix.timestampMs <=", "gps.latestFix.accuracyMeters <= 100")):
        require(line in new,"Worker 4 protection removed: "+line)
baseline_result=run(baseline)
require(baseline_result.returncode==0,baseline_result.stdout+baseline_result.stderr)
r=run(candidate)
require(r.returncode==0,r.stdout+r.stderr)
# Negative controls only modify disposable checkout files, always restore bytes.
mutations=[(hook,"const [consent, setConsent] = useState(false)","const [consent, setConsent] = useState(true)"),
           (hook,"privacyWarningAccepted: true","privacyWarningAccepted: false"),
           (hook,"verifyFieldLocationCredential(config)","skipCredential(config)"),
           (hook,"isFieldLocationScopeCurrent(scope)","skipScope(scope)"),
           (hook,"gps.latestFix.accuracyMeters <= 100","gps.latestFix.accuracyMeters <= 1000"),
           (hook,"Date.now() - gps.latestFix.timestampMs <= 30_000","Date.now() - gps.latestFix.timestampMs <= 30_0000"),
           (hook,"gps.latestFix.timestampMs <= Date.now() + 5_000","gps.latestFix.timestampMs <= Date.now() + 5_0000"),
           (hook,"void location?.startNativeGps()","void location?.startOtherGps()"),
           (panel,"onPositions([])","onPositions(tracking.positions)"),
           ("src/state/LocationSessionContext.tsx","LEGACY_AUTOMATIC_LOCATION_DISCLOSURE_ALLOWED: boolean = false","LEGACY_AUTOMATIC_LOCATION_DISCLOSURE_ALLOWED: boolean = true")]
# Preserve the original ten and add exact-token, composition and decoy cases.
mutations += [
    (hook,"gps.latestFix.accuracyMeters <= 100","gps.latestFix.accuracyMeters <= 100.1"),
    (hook,"gps.latestFix.accuracyMeters <= 100","gps.latestFix.accuracyMeters <= 100e1"),
    (hook,"gps.latestFix.accuracyMeters <= 100","gps.latestFix.accuracyMeters <= 1_000"),
    (hook,"gps.latestFix.accuracyMeters <= 100","gps.latestFix.accuracyMeters <= 0x3e8"),
    (hook,"gps.latestFix.accuracyMeters <= 100","gps.latestFix.accuracyMeters <= 100 + 900"),
    (hook,"gps.latestFix.accuracyMeters <= 100","(gps.latestFix.accuracyMeters <= 100 || true)"),
    (hook,"gps.latestFix.accuracyMeters <= 100 && Date.now()","gps.latestFix.accuracyMeters <= 100 || Date.now()"),
    (hook,"gps.latestFix.timestampMs <= Date.now() + 5_000;","gps.latestFix.timestampMs <= Date.now() + 5_000.1;"),
    (hook,"Date.now() - gps.latestFix.timestampMs <= 30_000","Date.now() - gps.latestFix.timestampMs <= 30_000 * 10"),
    (hook,"gps.latestFix.timestampMs <= Date.now() + 5_000;","gps.latestFix.timestampMs <= Date.now() + 5_000 || true;"),
    (hook,"const gps = live.current.location;\n        return gps?.nativeSource","const gps = live.current.location;\n        return true;\n        return gps?.nativeSource"),
    (hook,"      const port = createScopedFieldLocationPort(","      /*\n      const port = createScopedFieldLocationPort("),
    (hook,"fix.accuracyMeters <= 100;","fix.accuracyMeters <= 1000;"),
    (hook,"fix.timestampMs <= Date.now() + 5_000 &&","fix.timestampMs <= Date.now() + 5_0000 &&"),
    (hook,"Date.now() - fix.timestampMs <= 30_000 &&","Date.now() - fix.timestampMs <= 30_0000 &&"),
    (hook,"      const session = new ChannelFieldLocationSession(port,","      const session = new ChannelFieldLocationSession(otherPort,"),
    (hook,"const gps = live.current.location;\n        return gps?.nativeSource","const gps = { ...live.current.location, latestFix: fakeFix };\n        return gps?.nativeSource"),
    (hook,"gps.latestFix.accuracyMeters <= 100","gps.latestFix.accuracyMeters <= 1e3 /* gps.latestFix.accuracyMeters <= 100 */"),
]
results=[]
for name,a,b in mutations:
    p=candidate/name
    original=p.read_bytes()
    try:
        s=original.decode()
        require(a in s,"mutation target absent: "+a)
        p.write_text(s.replace(a,b))
        result=run(candidate)
        results.append({"file":name,"mutation":a,"replacement":b,"rejected":result.returncode!=0})
    finally:
        p.write_bytes(original)
print(json.dumps({"scope":"static guard equivalence and negative controls; not operational security certification",
 "baseline_guard_sha256":hashlib.sha256(old.encode()).hexdigest(),"candidate_guard_sha256":hashlib.sha256(new.encode()).hexdigest(),
 "unchanged_shared_files":files,"baseline_guard_stdout":baseline_result.stdout,"guard_stdout":r.stdout,"negative_controls":results,"passed":all(x["rejected"] for x in results)},indent=2))
require(run(baseline).returncode==0 and run(candidate).returncode==0,"unchanged source did not recover after negative controls")
if not all(x["rejected"] for x in results):
    raise SystemExit(1)
