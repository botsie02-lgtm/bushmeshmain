#!/usr/bin/env bash
set -euo pipefail
mkdir -p routing-evidence
adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable
adb shell svc data disable
adb shell settings get global airplane_mode_on | grep -x 1
adb shell getconf PAGE_SIZE | tee routing-evidence/runtime-page-size.txt
adb install -r "$(find android/routing-bridge/build/outputs/apk/release -name '*.apk' -print -quit)"
adb install -r "$(find android/routing-bridge/build/outputs/apk/androidTest/release -name '*.apk' -print -quit)"
adb shell am force-stop com.bushmeshmain.routingbridge
adb logcat -c
set +e
adb shell am instrument -w -r -e routingManifestSha "$(cut -d" " -f1 routing-evidence/regional-routing-manifest.sha256)" com.bushmeshmain.routingbridge.test/androidx.test.runner.AndroidJUnitRunner | tee routing-evidence/bridge-instrumentation.txt
rc=${PIPESTATUS[0]}
set -e
adb logcat -d > routing-evidence/bridge-logcat.txt
adb shell dumpsys meminfo com.bushmeshmain.routingbridge > routing-evidence/bridge-meminfo.txt
test "$rc" -eq 0
grep -F 'OK (2 tests)' routing-evidence/bridge-instrumentation.txt
grep -F 'CANONICAL_ROUTING_LEASE_PROOF' routing-evidence/bridge-logcat.txt | tee routing-evidence/canonical-routing-lease.txt
python3 - <<'PY'
import json,pathlib,statistics,math,re
p=pathlib.Path("routing-evidence")
lines=(p/"bridge-logcat.txt").read_text().splitlines()
marker="BUSHMESH_RN_ROUTING_PROOF_CHUNK "
parts=[re.fullmatch(r"(\d+)/(\d+):(.*)",l.split(marker,1)[1]) for l in lines if marker in l]
assert parts and all(parts), "Missing/truncated bridge proof chunks"
count=int(parts[0][2])
assert len(parts)==count and [int(p[1]) for p in parts]==list(range(count)) and all(int(p[2])==count for p in parts)
value=json.loads("".join(p[3] for p in parts))
assert value["legs"]==2 and value["geometry"]>5
assert len(value["timings"])==30
assert all(value[key] for key in ["admission","cancellation","staleResultRejected","corruptionRejected","leaseReacquired","outsideRejected","strictSnapRejected"])
assert value["leasesAcquired"]==value["leasesReleased"] and value["leasesAcquired"]>=4
assert len(value["nativeMeasurements"])==30
assert all(m["pssKb"]>0 and m["nativeMs"]>=0 for m in value["nativeMeasurements"])
assert all(math.isfinite(t) and t>=0 for t in value["timings"])
assert value["graph"]=="4217699195475d835fe8f57551483de4fad691a85f6b7778547082f0695d7f9e"
v=sorted(value["timings"])
value["medianMs"]=statistics.median(v)
value["p95Ms"]=v[math.ceil(len(v)*.95)-1]
value["minMs"]=v[0]
value["maxMs"]=v[-1]
value["maxNativePssKb"]=max(m["pssKb"] for m in value["nativeMeasurements"])
(p/"bridge-proof.json").write_text(json.dumps(value,indent=2))
print(value)
PY
