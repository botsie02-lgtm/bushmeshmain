#!/usr/bin/env bash
set -euo pipefail
mkdir -p worker8-evidence
adb shell am force-stop com.bushmeshmain
trap 'adb pull /sdcard/Android/data/com.bushmeshmain/files/worker8-proof worker8-evidence/ || true; adb logcat -d > worker8-evidence/logcat.txt' EXIT
adb shell am instrument -w -r -e class com.bushmeshmain.Worker8GeoJsonIdleTest com.bushmeshmain.test/androidx.test.runner.AndroidJUnitRunner | tee worker8-evidence/instrumentation.txt
grep -F 'OK (1 test)' worker8-evidence/instrumentation.txt
