#!/usr/bin/env bash
set -euo pipefail
adb shell am instrument -w -r -e class com.bushmeshmain.OperationalRegionalServicesTest com.bushmeshmain.test/androidx.test.runner.AndroidJUnitRunner | tee operational-regional-proof.txt
grep -F 'OK (1 test)' operational-regional-proof.txt
adb logcat -d -s BushMeshRoutingMulti:I > operational-multi-stop-native.txt
grep -F 'NATIVE_VALHALLA_MULTI_LEG_VERIFIED legs=3' operational-multi-stop-native.txt
grep -F 'VERIFIED_VIA_A latitude=' operational-multi-stop-native.txt
grep -F 'VERIFIED_VIA_B latitude=' operational-multi-stop-native.txt
