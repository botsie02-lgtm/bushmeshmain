#!/usr/bin/env bash
set -euo pipefail
trap 'rc=$?; adb logcat -d -s BushMeshRegional:I > regional-logcat.txt || true; exit "$rc"' EXIT
adb install android/app/build/outputs/apk/debug/app-debug.apk
adb install android/app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk
adb logcat -c
adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable
adb shell svc data disable
adb shell am instrument -w -r -e class com.bushmeshmain.regional.RegionalDataFeasibilityTest com.bushmeshmain.test/androidx.test.runner.AndroidJUnitRunner | tee regional-native.txt
grep -F 'OK (2 tests)' regional-native.txt
adb shell am instrument -w -r -e class 'com.bushmeshmain.regional.RegionalRestartProofTest#prepare' com.bushmeshmain.test/androidx.test.runner.AndroidJUnitRunner | tee regional-restart-prepare.txt
grep -F 'OK (1 test)' regional-restart-prepare.txt
adb shell am force-stop com.bushmeshmain
adb shell am instrument -w -r -e class 'com.bushmeshmain.regional.RegionalRestartProofTest#verifyAfterRestart' com.bushmeshmain.test/androidx.test.runner.AndroidJUnitRunner | tee regional-restart-verify.txt
grep -F 'OK (1 test)' regional-restart-verify.txt
routing_sha="$(cut -d ' ' -f1 regional-routing-manifest.txt)"
adb shell am instrument -w -r -e class com.bushmeshmain.regional.RegionalRoutingQualificationTest -e routingManifestSha "$routing_sha" com.bushmeshmain.test/androidx.test.runner.AndroidJUnitRunner | tee regional-routing.txt
grep -F 'OK (1 test)' regional-routing.txt
adb logcat -d -s BushMeshRegional:I > regional-logcat.txt
grep -F REGIONAL_ROUTING_LEASE_VERIFIED regional-logcat.txt
grep -F REGIONAL_RESTART_PREPARED regional-logcat.txt
grep -F REGIONAL_RESTART_VERIFIED regional-logcat.txt
grep -F REAL_REGIONAL_INSTALL_SEARCH_LEASE_PROOF regional-logcat.txt
grep -F ANDROID_FTS5_AVAILABLE= regional-logcat.txt
grep -F 'ANDROID_SEARCH_LATENCY samples=96' regional-logcat.txt
