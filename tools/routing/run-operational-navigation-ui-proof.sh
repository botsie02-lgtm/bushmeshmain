#!/usr/bin/env bash
set -euo pipefail
# CI disposable emulator only. Never run on a physical or user device.
test "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" = 1 || test "$(adb shell getprop ro.boot.qemu | tr -d '\r')" = 1
test "$(adb get-serialno | cut -d- -f1)" = emulator
mkdir -p navigation-ui-evidence
adb shell am force-stop com.bushmeshmain
adb install -r android/app/build/outputs/apk/release/app-release.apk
adb install -r android/app/build/outputs/apk/androidTest/release/app-release-androidTest.apk
adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable
adb shell svc data disable
adb shell cmd location set-location-enabled true
adb logcat -c
# Exercise the original Android GPS provider via the emulator console, never
# a JS event injection or LocationManager mock-test provider.
(
  while true; do
    adb emu geo fix 146.088 -37.053 700 9 0
    sleep 1
  done
) > navigation-ui-evidence/emulator-gnss-console.txt 2>&1 &
gnss_pid=$!
cleanup() {
  rc=$?
  kill "$gnss_pid" 2>/dev/null || true
  wait "$gnss_pid" 2>/dev/null || true
  adb logcat -d -s BushMeshNavUiProof:I BushMeshNavigationSpeech:I BushMeshVector:I BushMeshVectorLease:I ReactNativeJS:I AndroidRuntime:E > navigation-ui-evidence/logcat.txt || true
  adb pull /sdcard/Android/data/com.bushmeshmain/files/navigation-ui-proof navigation-ui-evidence/screenshots || true
  adb shell am force-stop com.bushmeshmain || true
  exit "$rc"
}
trap cleanup EXIT
adb shell am instrument -w -r -e class com.bushmeshmain.OperationalNavigationUiTest com.bushmeshmain.test/androidx.test.runner.AndroidJUnitRunner | tee navigation-ui-evidence/instrumentation.txt
grep -F 'OK (1 test)' navigation-ui-evidence/instrumentation.txt
adb logcat -d -s BushMeshNavUiProof:I > navigation-ui-evidence/phase-log.txt
test "$(grep -c 'NAV_UI_PHASE_PASS ' navigation-ui-evidence/phase-log.txt)" = 9
grep -F 'OPERATIONAL_RN_NAVIGATION_UI_PASS phases=9 emulator-only' navigation-ui-evidence/phase-log.txt

grep -F 'NAVIGATION_ROUTE_SPEECH_COMPLETED' navigation-ui-evidence/phase-log.txt
adb logcat -d -s BushMeshNavigationSpeech:I > navigation-ui-evidence/navigation-speech-log.txt
grep -F 'NAVIGATION_TTS_STARTED' navigation-ui-evidence/navigation-speech-log.txt
grep -F 'NAVIGATION_TTS_COMPLETED' navigation-ui-evidence/navigation-speech-log.txt

grep -F 'OPERATIONAL_VECTOR_AND_RASTER_NAVIGATION_PASS' navigation-ui-evidence/phase-log.txt
adb logcat -d -s BushMeshVector:I BushMeshVectorLease:I ReactNativeJS:I > navigation-ui-evidence/vector-log.txt
grep -F 'OPERATIONAL_VECTOR_NETWORK_GUARD_INSTALLED' navigation-ui-evidence/vector-log.txt
grep -E 'OPERATIONAL_VECTOR_RENDER roads=[1-9][0-9]* labels=[1-9][0-9]* vehicles=[1-9][0-9]* routes=[1-9][0-9]*' navigation-ui-evidence/vector-log.txt
grep -F 'NATIVE_DESTROYED handle=' navigation-ui-evidence/vector-log.txt
grep -F 'RELEASED handle=' navigation-ui-evidence/vector-log.txt
if grep -E 'REMOTE_MAP_REQUEST_BLOCKED|RELEASE_FAILED' navigation-ui-evidence/vector-log.txt; then exit 1; fi
