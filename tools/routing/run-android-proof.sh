#!/usr/bin/env bash
set -euo pipefail
mkdir -p routing-evidence
adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable
adb shell svc data disable
adb shell settings get global airplane_mode_on | grep -x 1
adb install -r "$(find android/routing-feasibility/build/outputs/apk/release -name '*.apk' -print -quit)"
adb install -r "$(find android/routing-feasibility/build/outputs/apk/androidTest/release -name '*.apk' -print -quit)"
adb shell am force-stop com.bushmeshmain.routingfeasibility
adb logcat -c
adb shell am instrument -w -r com.bushmeshmain.routingfeasibility.test/androidx.test.runner.AndroidJUnitRunner | tee routing-evidence/instrumentation.txt
grep -F 'OK (2 tests)' routing-evidence/instrumentation.txt
adb logcat -d -s BushMeshRoutingProof:I | tee routing-evidence/native-proof.txt
grep -F NATIVE_ROUTE_PROOF routing-evidence/native-proof.txt
grep -F NATIVE_RESTRICTION_PROOF routing-evidence/native-proof.txt
adb shell dumpsys meminfo com.bushmeshmain.routingfeasibility > routing-evidence/meminfo.txt

python3 - <<'PY'
import base64,json,pathlib,re
p=pathlib.Path("routing-evidence")
text=(p/"instrumentation.txt").read_text()
parts=re.findall(r"^INSTRUMENTATION_STATUS: routingProofChunk=(\d+)/(\d+):([A-Za-z0-9+/=]+)\s*$",text,re.M)
assert parts, "missing raw native route output"
count=int(parts[0][1])
assert len(parts)==count and [int(x[0]) for x in parts]==list(range(count)) and all(int(x[1])==count for x in parts)
raw=base64.b64decode("".join(x[2] for x in parts),validate=True)
route=json.loads(raw)
assert route["comparison"]["distanceMeters"]>0 and len(route["comparison"]["geometry"])>5 and route["comparison"]["maneuvers"]
assert route["strictDisplacementRejected"] and route["outsideCoverageRejected"] and len(route["via"]["legs"])==2
(p/"routing-proof.json").write_bytes(raw)
assert route["cancellationSettledAfterNativeCompletion"] and len(route["warmRuns"])==20
parts=re.findall(r"^INSTRUMENTATION_STATUS: restrictionProofChunk=(\d+)/(\d+):([A-Za-z0-9+/=]+)\s*$",text,re.M)
assert parts, "missing restriction evidence"
count=int(parts[0][1])
assert len(parts)==count and [int(x[0]) for x in parts]==list(range(count)) and all(int(x[1])==count for x in parts)
raw=base64.b64decode("".join(x[2] for x in parts),validate=True)
proof=json.loads(raw)
assert proof["onewayForward"] and proof["onewayReverse"] and proof["motorVehicleDenied"]
assert "barrierDenied" in proof or "barrierAlternate" in proof
assert "turnDenied" in proof or "turnAlternate" in proof
(p/"restriction-proof.json").write_bytes(raw)
PY
