#!/usr/bin/env bash
set -euo pipefail
out=vector-native-evidence
mkdir -p "$out"
# Record actual emulator/device graphics identity; do not infer it from the launch flag.
adb shell dumpsys SurfaceFlinger > "$out/surfaceflinger.txt"
adb shell getprop > "$out/device-properties.txt"
"$ANDROID_HOME/emulator/emulator" -version > "$out/emulator-version.txt" 2>&1 || printf "\nVersion probe failed; consult emulator action startup log for exact version.\n" >> "$out/emulator-version.txt"
cp /tmp/vector-mesa-host.txt "$out/host-graphics.txt"
grep -iE "GLES|Vulkan|ANGLE|llvmpipe|lavapipe|SwiftShader" "$out/surfaceflinger.txt" > "$out/graphics-identity.txt" || true
cat "$out/graphics-identity.txt"
# Do not accept silent fallback to the already failing SwiftShader implementation.
grep -iE "^GLES:.*(llvmpipe|lavapipe|Mesa)" "$out/graphics-identity.txt"
if grep -iE "^GLES:.*SwiftShader" "$out/graphics-identity.txt"; then
  echo "Unexpected SwiftShader backend" >&2
  exit 1
fi
pkg=com.bushmeshmain.vectorfeasibility
apk=$(find build-input -name app-release.apk -print -quit)
testapk=$(find build-input -name app-release-androidTest.apk -print -quit)
test -f "$apk" && test -f "$testapk"
sha256sum "$apk" "$testapk" | tee "$out/TESTED-APK-SHA256SUMS"
adb install -r "$apk"
adb install -r "$testapk"
runner=$(adb shell pm list instrumentation | tr -d '\r' | grep "$pkg" | head -1 | sed -E 's/^instrumentation:([^ ]+).*/\1/')
test -n "$runner"
collect(){
  adb logcat -d > "$out/logcat-$1.txt" || true
  adb shell dumpsys meminfo "$pkg" > "$out/memory-$1.txt" || true
  adb shell dumpsys gfxinfo "$pkg" framestats > "$out/frame-stats-$1.txt" || true
  adb pull "/sdcard/Android/data/$pkg/files" "$out/screenshots-$1" || true
}
trap 'status=$?; collect failure; exit "$status"' EXIT
adb logcat -G 32M
adb shell pm clear "$pkg"
adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable
adb shell svc data disable
test "$(adb shell settings get global airplane_mode_on | tr -d '\r')" = 1
adb logcat -c
adb shell am instrument -w -r -e class com.bushmeshmain.vector.VectorFeasibilityUiTest "$runner" | tee "$out/instrumentation-offline.txt"
collect offline
python -I tools/maps/vector_feasibility/verify_instrumentation_evidence.py offline "$out" | tee "$out/evidence-gates-offline.txt"
adb shell pm clear "$pkg"
adb shell cmd connectivity airplane-mode disable
adb shell svc wifi enable
adb shell svc data enable
sleep 10
adb shell dumpsys connectivity > "$out/connectivity-online.txt"
adb logcat -c
adb shell am instrument -w -r -e class com.bushmeshmain.vector.VectorFeasibilityUiTest -e onlineOnly true "$runner" | tee "$out/instrumentation-online.txt"
collect online
python -I tools/maps/vector_feasibility/verify_instrumentation_evidence.py online "$out" | tee "$out/evidence-gates-online.txt"
# The failure collection trap remains armed until both complete phase gates pass.
trap - EXIT
