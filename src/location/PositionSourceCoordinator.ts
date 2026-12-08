import type {BushMeshLocationFix} from './positionPlanner';
import type {PositionObservationV2, PositionSourcePreference, SelectedPositionV2} from './positionSourceContracts';

export const PREFERRED_NAVIGATION_FIX_AGE_MS = 5_000;
const finite = (value: number | null | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/** Only called by the existing Android singleton's accepted callback.
 * Wall-clock disagreement is unknown, not an invented acquisition time.
 * A nativeVerified flag is not itself an authorization credential.
 */
export function androidPositionObservation(fix: BushMeshLocationFix, generation: number,
  wall: number, monotonic: number): PositionObservationV2 {
  const acquired = fix.nativeVerified === true && Number.isSafeInteger(fix.timestampMs) &&
    fix.timestampMs > 0 ? fix.timestampMs : null;
  const age = acquired !== null && acquired <= wall ? wall - acquired : null;
  return {
    version: 2, source: 'android-gps', evidence: 'android-native-fix',
    sourceInstanceId: 'android-session', sessionGeneration: generation, fixSequence: null,
    latitude: fix.latitude, longitude: fix.longitude, acquiredAtMs: acquired,
    receivedAtMs: wall, receivedMonotonicMs: monotonic, fixAgeUpperBoundMs: age,
    validity: acquired === null ? 'unknown' : 'valid',
    freshness: age === null ? 'unknown' : age <= PREFERRED_NAVIGATION_FIX_AGE_MS ? 'live' : 'stale',
    accuracyMeters: finite(fix.accuracyMeters), altitudeMeters: finite(fix.altitudeMeters),
    speedKmh: finite(fix.speedKmh), headingDegrees: finite(fix.headingDegrees),
    satelliteCount: null, hdop: null,
  };
}

export function freshAndroidObservation(value: PositionObservationV2 | null,
  generation: number, wall: number, mono: number): PositionObservationV2 | null {
  if (!value || value.source !== 'android-gps' || value.evidence !== 'android-native-fix' ||
      value.validity !== 'valid' || value.freshness !== 'live' ||
      value.sessionGeneration !== generation || value.latitude === null || value.longitude === null ||
      !Number.isFinite(value.latitude) || Math.abs(value.latitude) > 90 ||
      !Number.isFinite(value.longitude) || Math.abs(value.longitude) > 180 ||
      value.acquiredAtMs === null || !Number.isFinite(value.acquiredAtMs) ||
      value.fixAgeUpperBoundMs === null || !Number.isFinite(value.fixAgeUpperBoundMs) ||
      value.fixAgeUpperBoundMs < 0 || !Number.isFinite(wall) || !Number.isFinite(mono) ||
      !Number.isFinite(value.receivedMonotonicMs) || mono < value.receivedMonotonicMs ||
      wall < value.acquiredAtMs) return null;
  const age = Math.max(wall - value.acquiredAtMs,
    value.fixAgeUpperBoundMs + mono - value.receivedMonotonicMs);
  return age <= PREFERRED_NAVIGATION_FIX_AGE_MS ? {...value, freshness: 'live'} : null;
}

/** Infrastructure only. The approval gate intentionally excludes every node source,
 * even an apparently atomic fix. No caller-supplied capability can enable it. */
export function selectPositionV2(input: {
  preference: PositionSourcePreference;
  android: PositionObservationV2 | null;
  historical: PositionObservationV2 | null;
  generation: number;
  revision: number;
  wall: number;
  monotonic: number;
}): SelectedPositionV2 {
  const phone = freshAndroidObservation(input.android, input.generation, input.wall, input.monotonic);
  const live = input.preference === 'vehicle-node' ? null : phone;
  const last = input.historical;
  const historical = last && last.source === 'android-gps' &&
    last.evidence === 'android-native-fix' && last.validity === 'valid'
    ? {...last, freshness: 'historical' as const} : null;
  return {
    preference: input.preference,
    state: live ? 'live' : historical ? 'historical' : 'unavailable',
    reason: input.preference === 'vehicle-node' ? 'node-unqualified' :
      live ? 'preferred-source-available' : 'phone-unavailable',
    activeSource: live ? 'android-gps' : null,
    live, lastKnown: historical, transitionRevision: input.revision,
    evaluatedAtMonotonicMs: input.monotonic,
  };
}
