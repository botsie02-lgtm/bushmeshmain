#!/usr/bin/env bash
set -euo pipefail
input="$1"
out="$2"
pkg=com.bushmeshmain.nodegpsdiagnostic
runner="$pkg.test/androidx.test.runner.AndroidJUnitRunner"
mkdir -p "$out"
# Strictly CI-only. No existing application is removed or reset.
case "$(adb get-serialno)" in emulator-*) ;; *) exit 2;; esac
adb shell getprop ro.kernel.qemu | tr -d '\r' | grep -qx 1
adb shell getprop ro.build.version.sdk | tr -d '\r' | grep -qx 36
trap 'adb logcat -d -b crash > "$out/crash.txt" || true; adb logcat -d -t 3000 > "$out/logcat.txt" || true; adb pull "/sdcard/Android/data/$pkg/files/node-gps-failure.png" "$out/node-gps-failure.png" >/dev/null 2>&1 || true' EXIT
adb shell input keyevent 82
adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable
adb shell svc data disable
adb shell settings get global airplane_mode_on | tr -d '\r' | grep -qx 1
adb install "$input/app-release.apk"
adb install "$input/runtime-tests.apk"
adb shell am start -W -n "$pkg/com.bushmeshmain.MainActivity" | tee "$out/launch.txt"
grep -Fq 'Status: ok' "$out/launch.txt"
run_test() {
  local class="$1"
  adb shell am force-stop "$pkg"
  adb shell am instrument -w -r -e class "com.bushmeshmain.radio.$class" "$runner" | tee "$out/$class.txt"
  grep -Eq 'OK \([1-9][0-9]* tests?\)' "$out/$class.txt"
  ! grep -Eq 'FAILURES!!!|INSTRUMENTATION_FAILED|Process crashed' "$out/$class.txt"
}
adb logcat -c
run_test 'NodeGpsDiagnosticUiTest#realSettingsDisabledGatesAndRedactedExportOffline'
adb logcat -d -s BushMeshNodeGpsTest:I | tee "$out/node-gps-proof.txt"
grep -Fq 'NODE_GPS_OFFLINE_UI_EXPORT_GATES_VERIFIED reports=3 hardware=none' "$out/node-gps-proof.txt"
for name in node-gps-disabled-gates.png node-gps-export.png node-gps-redacted-export.json; do
  adb pull "/sdcard/Android/data/$pkg/files/$name" "$out/$name"
  test -s "$out/$name"
done
run_test RuntimeLifecycleDeniedTest
run_test ProtectedChannelKeyWindowTest
run_test ProtectedInvitationWindowTest
# Existing native storage test uses a unique scratch key/archive, never live trips.
run_test 'HistoryNativeStorageTest#independentTripArchiveNativeCapacityAndReadback'
adb logcat -d -s BushMeshHistoryScale:I | tee "$out/trip-native-proof.txt"
grep -Fq 'CONVOY_TRIP_NATIVE_SCALE points=6000' "$out/trip-native-proof.txt"
# Permission grants are strictly inside the isolated CI emulator, not field steps.
for permission in BLUETOOTH_CONNECT ACCESS_FINE_LOCATION; do
  adb shell pm grant "$pkg" "android.permission.$permission"
done
adb shell svc bluetooth disable
adb shell cmd location set-location-enabled true
run_test RuntimeLifecycleGrantedTest
run_test 'NodeGpsDiagnosticUiTest#phoneGpsPreferencesAndExplicitStartStop'
adb logcat -d -s BushMeshNodeGpsTest:I | tee "$out/phone-gps-proof.txt"
grep -Fq 'NODE_GPS_PHONE_SETTINGS_AND_NATIVE_START_STOP_VERIFIED' "$out/phone-gps-proof.txt"
adb pull "/sdcard/Android/data/$pkg/files/node-gps-phone-active.png" "$out/node-gps-phone-active.png"
test -s "$out/node-gps-phone-active.png"
adb logcat -d -b crash > "$out/final-crash.txt"
! grep -Fq "$pkg" "$out/final-crash.txt"
