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
grep -F 'OK (1 test)' routing-evidence/instrumentation.txt
adb logcat -d -s BushMeshRoutingProof:I | tee routing-evidence/native-proof.txt
grep -F NATIVE_ROUTE_PROOF routing-evidence/native-proof.txt
adb shell dumpsys meminfo com.bushmeshmain.routingfeasibility > routing-evidence/meminfo.txt
