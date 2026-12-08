#!/usr/bin/env bash
# Run explicitly identified real native instrumentation on a disposable emulator.
# No production changes, no permission grants, no physical-device fixture reset.
set -euo pipefail
if [ "$#" -ne 9 ]; then
  echo "usage: $0 source-sha apk apk-sha test-apk test-apk-sha package class expected-test-count output" >&2
  exit 2
fi
source_sha="$1"; apk="$2"; apk_sha="$3"; tests="$4"; tests_sha="$5"
pkg="$6"; class="$7"; count="$8"; out="$9"
case "$pkg" in com.bushmeshmain.radioredesign|com.bushmeshmain.routingfeasibility|com.bushmeshmain.vectorfeasibility|com.bushmeshmain.radioredesign.vectorfeasibility|com.bushmeshmain.nodegpsdiagnostic) ;; *) echo "unrecognised test package" >&2; exit 2;; esac
[[ "$source_sha" =~ ^[a-f0-9]{40}$ && "$apk_sha" =~ ^[a-f0-9]{64}$ && "$tests_sha" =~ ^[a-f0-9]{64}$ ]]
[[ "$class" =~ ^[A-Za-z0-9_.]+(#[A-Za-z0-9_]+)?$ && "$count" =~ ^[1-9][0-9]*$ ]]
[ "$(sha256sum "$apk" | cut -d' ' -f1)" = "$apk_sha" ]
[ "$(sha256sum "$tests" | cut -d' ' -f1)" = "$tests_sha" ]
case "$(adb get-serialno)" in emulator-*) ;; *) echo "disposable emulator required" >&2; exit 2;; esac
[ "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" = 1 ]
mkdir -p "$out"
printf 'source=%s\napk=%s\ntest_apk=%s\npackage=%s\nclass=%s\nexpected=%s\n' "$source_sha" "$apk_sha" "$tests_sha" "$pkg" "$class" "$count" > "$out/identity.txt"
adb shell getprop ro.build.version.sdk > "$out/api.txt"
adb shell getprop ro.product.cpu.abi > "$out/abi.txt"
adb shell getconf PAGE_SIZE | tr -d '\r' > "$out/page-size.txt"
if [ -n "${REQUIRED_PAGE_SIZE:-}" ]; then
  [[ "$REQUIRED_PAGE_SIZE" =~ ^(4096|16384)$ ]]
  grep -qx "$REQUIRED_PAGE_SIZE" "$out/page-size.txt" || { echo "Actual runtime page size mismatch; refusing installation" >&2; exit 1; }
fi
adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable
adb shell svc data disable
[ "$(adb shell settings get global airplane_mode_on | tr -d '\r')" = 1 ]
adb install -r "$apk"
adb install -r "$tests"
adb shell am force-stop "$pkg"
# Record pre-test context; collect failure evidence even if instrumentation dies.
adb shell cat /proc/meminfo > "$out/memory-before.txt"
adb shell dumpsys activity exit-info "$pkg" > "$out/exit-info-before.txt" 2>&1 || true
adb shell pm list instrumentation > "$out/instrumentation-registry.txt"
adb logcat -b all -c
monitor=""
collect() {
  local rc=$?
  trap - EXIT
  if [ -n "$monitor" ]; then kill "$monitor" 2>/dev/null || true; wait "$monitor" 2>/dev/null || true; fi
  adb logcat -b all -d -v threadtime > "$out/logcat.txt" 2>&1 || true
  adb logcat -b crash -d -v threadtime > "$out/crash.txt" 2>&1 || true
  adb shell dumpsys activity exit-info "$pkg" > "$out/exit-info-after.txt" 2>&1 || true
  adb shell cat /proc/meminfo > "$out/memory-after.txt" 2>&1 || true
  adb shell dumpsys meminfo "$pkg" > "$out/meminfo.txt" 2>&1 || true
  adb shell dumpsys gfxinfo "$pkg" framestats > "$out/framestats.txt" 2>&1 || true
  adb shell dumpsys dropbox --print data_app_native_crash > "$out/native-crash-dropbox.txt" 2>&1 || true
  adb shell dumpsys dropbox --print data_app_crash > "$out/java-crash-dropbox.txt" 2>&1 || true
  adb shell ls -l /data/tombstones > "$out/tombstone-list.txt" 2>&1 || true
  # Preserve test-generated screenshots before any next invocation or emulator
  # shutdown. A post-test hierarchy is not the hierarchy at assertion failure.
  if [ "$pkg" = com.bushmeshmain.nodegpsdiagnostic ]; then
    for name in node-gps-failure.png node-gps-disabled-gates.png node-gps-export.png node-gps-redacted-export.json; do
      adb pull "/sdcard/Android/data/$pkg/files/$name" "$out/$name" >> "$out/pull-diagnostics.txt" 2>&1 || true
    done
  fi
  if [ "$rc" -ne 0 ]; then
    adb exec-out screencap -p > "$out/post-test-screen.png" 2>/dev/null || true
    timeout 15s adb shell uiautomator dump /sdcard/worker7-post-test.xml > "$out/post-test-hierarchy-status.txt" 2>&1 && adb pull /sdcard/worker7-post-test.xml "$out/post-test-hierarchy.xml" >> "$out/post-test-hierarchy-status.txt" 2>&1 || true
    adb shell dumpsys window > "$out/post-test-window.txt" 2>&1 || true
  fi
  printf '%s\n' "$rc" > "$out/probe-exit-code.txt"
  exit "$rc"
}
trap collect EXIT
(
  while :; do
    date -u +%FT%TZ
    adb shell "grep -E '^(MemTotal|MemAvailable|MemFree|SwapTotal|SwapFree):' /proc/meminfo; pidof $pkg || true"
    sleep 1
  done
) > "$out/memory-samples.txt" 2>&1 &
monitor=$!
adb shell am instrument -w -r -e class "$class" "$pkg.test/androidx.test.runner.AndroidJUnitRunner" | tee "$out/instrumentation.txt"
grep -Eq "OK \($count tests?\)" "$out/instrumentation.txt"
if grep -Eq 'FAILURES!!!|INSTRUMENTATION_FAILED|Process crashed|INSTRUMENTATION_ABORTED' "$out/instrumentation.txt"; then exit 1; fi
# The test runner's successful exit is not a benchmark or proof of zero network access.
# Scenario-specific assertions, traces and packet accounting must be reviewed separately.
