#!/usr/bin/env bash
set -euo pipefail
root="$(pwd)"
cd android
chmod +x gradlew
# Record repository reachability without replacing or bypassing the pinned plugin.
marker=https://plugins.gradle.org/m2/org/gradle/toolchains/foojay-resolver-convention/org.gradle.toolchains.foojay-resolver-convention.gradle.plugin/0.5.0/org.gradle.toolchains.foojay-resolver-convention.gradle.plugin-0.5.0.pom
for attempt in 1 2 3; do
  log="$root/regional-gradle-preflight-$attempt.txt"
  curl --location --silent --show-error --max-time 25 --output /dev/null --write-out 'PLUGIN_MARKER_HTTP=%{http_code}\n' "$marker" | tee "$log" || true
  args=(help --no-daemon --stacktrace --info --init-script "$root/tools/maps/v2/regional-gradle-plugin.init.gradle")
  if ((attempt > 1)); then args+=(--refresh-dependencies); fi
  if ./gradlew "${args[@]}" 2>&1 | tee -a "$log"; then exit 0; fi
  # Retry resolution failures only; compilation/test failures never retried here.
  if ! grep -Eiq 'could not resolve|could not (get|head)|plugin .* was not found|connection timed out|read timed out|status code (429|50[0234])' "$log"; then exit 1; fi
  if ((attempt < 3)); then sleep "$((attempt*15))"; fi
done
exit 1
