#!/usr/bin/env bash
# Run explicitly identified real native instrumentation on a disposable emulator.
# No production changes, no permission grants, no physical-device fixture reset.
set -euo pipefail
if [ "$#" -ne 8 ]; then
  echo "usage: $0 source-sha apk apk-sha test-apk test-apk-sha class expected-test-count output" >&2
  exit 2
fi
source_sha="$1"; apk="$2"; apk_sha="$3"; tests="$4"; tests_sha="$5"
class="$6"; count="$7"; out="$8"
[[ "$source_sha" =~ ^[a-f0-9]{40}$ && "$apk_sha" =~ ^[a-f0-9]{64}$ && "$tests_sha" =~ ^[a-f0-9]{64}$ ]]
[[ "$class" =~ ^[A-Za-z0-9_.]+$ && "$count" =~ ^[1-9][0-9]*$ ]]
[ "$(sha256sum "$apk" | cut -d' ' -f1)" = "$apk_sha" ]
[ "$(sha256sum "$tests" | cut -d' ' -f1)" = "$tests_sha" ]
case "$(adb get-serialno)" in emulator-*) ;; *) echo "disposable emulator required" >&2; exit 2;; esac
[ "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" = 1 ]
mkdir -p "$out"
printf 'source=%s\napk=%s\ntest_apk=%s\nclass=%s\nexpected=%s\n' "$source_sha" "$apk_sha" "$tests_sha" "$class" "$count" > "$out/identity.txt"
adb shell getprop ro.build.version.sdk > "$out/api.txt"
adb shell getprop ro.product.cpu.abi > "$out/abi.txt"
adb shell getconf PAGE_SIZE > "$out/page-size.txt"
adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable
adb shell svc data disable
[ "$(adb shell settings get global airplane_mode_on | tr -d '\r')" = 1 ]
adb install -r "$apk"
adb install -r "$tests"
pkg=com.bushmeshmain.radioredesign
adb shell am force-stop "$pkg"
adb logcat -c
trap 'adb logcat -d > "$out/logcat.txt" || true; adb shell dumpsys meminfo "$pkg" > "$out/meminfo.txt" || true; adb shell dumpsys gfxinfo "$pkg" framestats > "$out/framestats.txt" || true' EXIT
adb shell am instrument -w -r -e class "$class" "$pkg.test/androidx.test.runner.AndroidJUnitRunner" | tee "$out/instrumentation.txt"
grep -Eq "OK \($count tests?\)" "$out/instrumentation.txt"
if grep -Eq 'FAILURES!!!|INSTRUMENTATION_FAILED|Process crashed' "$out/instrumentation.txt"; then exit 1; fi
# The test runner's successful exit is not a benchmark or proof of zero network access.
# Scenario-specific assertions, traces and packet accounting must be reviewed separately.
