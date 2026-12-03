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
# A boot-completed flag alone did not guarantee a stable guest on the
# previous run. Require adequate observed free memory, not altered LMK rules.
adb shell cat /proc/meminfo > "$out/guest-memory-initial.txt"
adb shell getprop sys.boot_completed | tr -d '\r' | grep -qx 1
adb shell input keyevent 82
# Record actual display configuration, do not override it to make tests pass.
adb shell wm size | tr -d '\r' | tee "$out/display-size.txt"
adb shell wm density | tr -d '\r' | tee "$out/display-density.txt"
adb shell settings get system font_scale | tr -d '\r' | tee "$out/font-scale.txt"
adb shell dumpsys display > "$out/display-details.txt"
adb shell dumpsys window displays > "$out/display-window-bounds.txt"
# Match the original qualified Pixel 6 portrait geometry. Reject accidental
# fallback to the former generic 320x640 profile.
grep -Eq '^Physical size: 1080x2400
stable=0
for attempt in $(seq 1 30); do
  available=$(adb shell cat /proc/meminfo | tr -d '\r' | awk '/^MemAvailable:/ {print $2}')
  total=$(adb shell cat /proc/meminfo | tr -d '\r' | awk '/^MemTotal:/ {print $2}')
  [[ "$available" =~ ^[0-9]+$ && "$total" =~ ^[0-9]+$ ]]
  printf '%s total_kib=%s available_kib=%s\n' "$(date -u +%FT%TZ)" "$total" "$available" | tee -a "$out/boot-memory-samples.txt"
  # Reject unexpectedly undersized images rather than certify an unfit host.
  [ "$total" -ge 3500000 ]
  if [ "$available" -ge 1048576 ]; then stable=$((stable+1)); else stable=0; fi
  if [ "$stable" -ge 3 ]; then break; fi
  sleep 3
done
[ "$stable" -ge 3 ] || { echo "Guest did not reach stable memory headroom" >&2; exit 1; }
adb shell cat /proc/meminfo > "$out/guest-memory-ready.txt"
adb logcat -b all -d -v threadtime > "$out/boot-logcat.txt" 2>&1 || true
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
# The exact original instrumentation checks the native export contents. Also
# retain its actual output and screenshots as mandatory independent evidence.
for name in node-gps-disabled-gates.png node-gps-export.png node-gps-redacted-export.json; do
  test -s "$out/NodeGpsDiagnosticUiTest/$name"
done
echo '16K_DIAGNOSTIC_SCOPED_RUNTIME_PASS x86_64' | tee "$out/result.txt"
 "$out/display-size.txt"
! grep -q '^Override size:' "$out/display-size.txt"
! grep -q '^Override density:' "$out/display-density.txt"
stable=0
for attempt in $(seq 1 30); do
  available=$(adb shell cat /proc/meminfo | tr -d '\r' | awk '/^MemAvailable:/ {print $2}')
  total=$(adb shell cat /proc/meminfo | tr -d '\r' | awk '/^MemTotal:/ {print $2}')
  [[ "$available" =~ ^[0-9]+$ && "$total" =~ ^[0-9]+$ ]]
  printf '%s total_kib=%s available_kib=%s\n' "$(date -u +%FT%TZ)" "$total" "$available" | tee -a "$out/boot-memory-samples.txt"
  # Reject unexpectedly undersized images rather than certify an unfit host.
  [ "$total" -ge 3500000 ]
  if [ "$available" -ge 1048576 ]; then stable=$((stable+1)); else stable=0; fi
  if [ "$stable" -ge 3 ]; then break; fi
  sleep 3
done
[ "$stable" -ge 3 ] || { echo "Guest did not reach stable memory headroom" >&2; exit 1; }
adb shell cat /proc/meminfo > "$out/guest-memory-ready.txt"
adb logcat -b all -d -v threadtime > "$out/boot-logcat.txt" 2>&1 || true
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
