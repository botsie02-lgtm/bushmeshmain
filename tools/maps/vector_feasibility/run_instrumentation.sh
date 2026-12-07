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
! grep -iE "^GLES:.*SwiftShader" "$out/graphics-identity.txt"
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
trap 'collect failure' EXIT
adb logcat -G 32M
adb shell pm clear "$pkg"
adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable
adb shell svc data disable
test "$(adb shell settings get global airplane_mode_on | tr -d '\r')" = 1
adb logcat -c
adb shell am instrument -w -r -e class com.bushmeshmain.vector.VectorFeasibilityUiTest "$runner" | tee "$out/instrumentation-offline.txt"
collect offline
grep -F 'OK (1 test)' "$out/instrumentation-offline.txt"
grep -F 'VECTOR_FEASIBILITY_INSTRUMENTATION_PASS cycles=50' "$out/logcat-offline.txt"
grep -F 'SDK_INITIALISED_NETWORK_GUARD_INSTALLED' "$out/logcat-offline.txt"
# Explicit visible symbol proof for both data sources and both styles.
for case in tippecanoe tippecanoe-night planetiler-offline planetiler-night; do
  for kind in labels sprites; do
    grep -E "VISIBLE_SYMBOL_PROOF $case instance=[0-9]+ kind=$kind changed=[0-9]+" "$out/logcat-offline.txt"
  done
done
test "$(grep -c 'VECTOR_LIFECYCLE ' "$out/logcat-offline.txt")" -eq 50
! grep -F 'REMOTE_MAP_REQUEST_BLOCKED' "$out/logcat-offline.txt"
adb shell pm clear "$pkg"
adb shell cmd connectivity airplane-mode disable
adb shell svc wifi enable
adb shell svc data enable
sleep 10
adb shell dumpsys connectivity > "$out/connectivity-online.txt"
adb logcat -c
adb shell am instrument -w -r -e class com.bushmeshmain.vector.VectorFeasibilityUiTest -e onlineOnly true "$runner" | tee "$out/instrumentation-online.txt"
collect online
grep -F 'OK (1 test)' "$out/instrumentation-online.txt"
grep -F 'SDK_INITIALISED_NETWORK_GUARD_INSTALLED' "$out/logcat-online.txt"
grep -F 'pack=openmaptiles' "$out/logcat-online.txt"
for case in tippecanoe planetiler-online; do
  for kind in labels sprites; do
    grep -E "VISIBLE_SYMBOL_PROOF $case instance=[0-9]+ kind=$kind changed=[0-9]+" "$out/logcat-online.txt"
  done
done
grep -F 'pack=openmaptiles' "$out/logcat-offline.txt"
grep -E 'BushMeshVectorLease.*ACQUIRE handle=.*pack=bushmesh-vic-high-country-vector-v2-carto-v1
# Every release must follow actual native destruction unless explicitly unpublished.
python tools/maps/vector_feasibility/verify_lease_log.py "$out/logcat-offline.txt" 50
python tools/maps/vector_feasibility/verify_lease_log.py "$out/logcat-online.txt" 3
! grep -F 'REMOTE_MAP_REQUEST_BLOCKED' "$out/logcat-online.txt"
trap - EXIT
 "$out/logcat-offline.txt"
for case in planetiler-offline planetiler-night planetiler-online; do
  log="$out/logcat-offline.txt"
  if [ "$case" = planetiler-online ]; then log="$out/logcat-online.txt"; fi
  for viewport in dense sparse; do
    for part in icon text; do
      grep -F "CAMP_PIXEL_PROOF name=$case viewport=$viewport part=$part " "$log"
    done
    for cycle in 0 1; do
      grep -F "CAMP_VISIBILITY_RESTORED name=$case viewport=$viewport cycle=$cycle " "$log"
    done
  done
done
# Every release must follow actual native destruction unless explicitly unpublished.
python tools/maps/vector_feasibility/verify_lease_log.py "$out/logcat-offline.txt" 50
python tools/maps/vector_feasibility/verify_lease_log.py "$out/logcat-online.txt" 3
! grep -F 'REMOTE_MAP_REQUEST_BLOCKED' "$out/logcat-online.txt"
trap - EXIT
