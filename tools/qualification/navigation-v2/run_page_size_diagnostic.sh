#!/usr/bin/env bash
set -euo pipefail
export REQUIRED_PAGE_SIZE=16384
out=page-size-evidence
mkdir -p "$out"
case "$(adb get-serialno)" in emulator-*) ;; *) exit 2;; esac
adb shell getprop ro.kernel.qemu | tr -d '\r' | grep -qx 1
adb shell getconf PAGE_SIZE | tr -d '\r' | tee "$out/actual-page-size.txt"
grep -qx 16384 "$out/actual-page-size.txt"
adb shell getprop ro.build.version.sdk | tr -d '\r' | tee "$out/actual-api.txt"
[[ "$(cat "$out/actual-api.txt")" -ge 35 ]]
adb shell getprop ro.product.cpu.abi | tr -d '\r' | tee "$out/actual-abi.txt"
grep -qx x86_64 "$out/actual-abi.txt"
adb shell getprop ro.build.fingerprint > "$out/build-fingerprint.txt"
adb shell input keyevent 82
# No permission grants and no physical device access.
for class in 'NodeGpsDiagnosticUiTest#realSettingsDisabledGatesAndRedactedExportOffline' 'HistoryNativeStorageTest#independentTripArchiveNativeCapacityAndReadback'; do
  bash tools/qualification/navigation-v2/run_native_probe.sh \
    693ed5e7eb6aa776c36ebf1679ce1f8c7eb2a919 \
    page-size-input/app.apk 20db94246f194aa9f4b41c946cf881748124147dd1ddada1fcaaadbba54bb107 \
    page-size-input/tests.apk f584f937d35bd779b4f25abc02b6497724ca133db73d77b1119b12efd31cfde8 \
    com.bushmeshmain.nodegpsdiagnostic "com.bushmeshmain.radio.$class" 1 "$out/${class%%#*}"
done
grep -F 'NODE_GPS_OFFLINE_UI_EXPORT_GATES_VERIFIED reports=3 hardware=none' "$out/NodeGpsDiagnosticUiTest/logcat.txt"
grep -F 'CONVOY_TRIP_NATIVE_SCALE points=6000' "$out/HistoryNativeStorageTest/logcat.txt"
echo '16K_DIAGNOSTIC_SCOPED_RUNTIME_PASS x86_64' | tee "$out/result.txt"
