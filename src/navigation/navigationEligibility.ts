import type {Coordinate} from '../convoy/convoy';

/**
 * Structural projection of Worker 4 PositionObservationV2. This is not a
 * position provider or selection policy. The canonical owner supplies the
 * explicit eligibility decision; absent integration fails closed.
 */
export type NavigationObservationProjection = Readonly<{
  version: 2;
  source: string;
  evidence: string;
  sourceInstanceId: string;
  sessionGeneration: number;
  latitude: number | null;
  longitude: number | null;
  acquiredAtMs: number | null;
  receivedMonotonicMs: number;
  fixAgeUpperBoundMs: number | null;
  validity: string;
  freshness: string;
  accuracyMeters: number | null;
}>;

export type NavigationEligibilityInput = Readonly<{
  observation: NavigationObservationProjection | null;
  navigationEligible: boolean;
}>;

export type EligibleNavigationFix = Coordinate & {
  accuracyMeters: number;
  sourceInstanceId: string;
  sessionGeneration: number;
  acquiredAtMs: number;
  receivedMonotonicMs: number;
};

export function eligibleNavigationFix(
  input: NavigationEligibilityInput | null | undefined,
  wallMs: number,
  monoMs: number,
): EligibleNavigationFix | null {
  const o = input?.observation;
  if (!input?.navigationEligible || !o || o.version !== 2 ||
      o.source !== 'android-gps' || o.evidence !== 'android-native-fix' ||
      o.validity !== 'valid' || o.freshness !== 'live' ||
      typeof o.sourceInstanceId !== 'string' || !o.sourceInstanceId ||
      !Number.isSafeInteger(o.sessionGeneration) || o.sessionGeneration < 0 ||
      o.latitude === null || o.longitude === null ||
      !Number.isFinite(o.latitude) || Math.abs(o.latitude) > 90 ||
      !Number.isFinite(o.longitude) || Math.abs(o.longitude) > 180 ||
      o.acquiredAtMs === null || !Number.isFinite(o.acquiredAtMs) ||
      o.fixAgeUpperBoundMs === null || !Number.isFinite(o.fixAgeUpperBoundMs) ||
      o.fixAgeUpperBoundMs < 0 || !Number.isFinite(o.receivedMonotonicMs) ||
      !Number.isFinite(wallMs) || !Number.isFinite(monoMs) ||
      wallMs < o.acquiredAtMs || monoMs < o.receivedMonotonicMs ||
      o.accuracyMeters === null || !Number.isFinite(o.accuracyMeters) ||
      o.accuracyMeters < 0 || o.accuracyMeters > 50) {
    return null;
  }
  const age = Math.max(wallMs - o.acquiredAtMs,
    o.fixAgeUpperBoundMs + monoMs - o.receivedMonotonicMs);
  return age <= 5000 ? {
    latitude: o.latitude, longitude: o.longitude, accuracyMeters: o.accuracyMeters,
    sourceInstanceId:o.sourceInstanceId, sessionGeneration:o.sessionGeneration,
    acquiredAtMs:o.acquiredAtMs, receivedMonotonicMs:o.receivedMonotonicMs,
  } : null;
}
