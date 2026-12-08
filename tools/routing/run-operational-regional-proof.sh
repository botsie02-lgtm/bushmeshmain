#!/usr/bin/env bash
set -euo pipefail
adb shell am instrument -w -r -e class com.bushmeshmain.OperationalRegionalServicesTest com.bushmeshmain.test/androidx.test.runner.AndroidJUnitRunner | tee operational-regional-proof.txt
grep -F 'OK (1 test)' operational-regional-proof.txt
