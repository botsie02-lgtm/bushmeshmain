/** Canonical local position contract. Local eligibility is not disclosure consent. */
export type PositionSource = 'android-gps' | 'meshcore-node-gps' |
  'meshcore-node-telemetry' | 'configured-coordinate' | 'simulated';
export type PositionEvidence = 'android-native-fix' | 'node-atomic-fix' |
  'node-correlated-observation' | 'node-cached-telemetry' | 'configuration' | 'simulation';
export type PositionValidity = 'valid' | 'invalid' | 'unknown';
export type PositionFreshness = 'live' | 'stale' | 'historical' | 'unknown';

export interface PositionObservationV2 {
  readonly version: 2;
  readonly source: PositionSource;
  readonly evidence: PositionEvidence;
  readonly sourceInstanceId: string;
  readonly sessionGeneration: number;
  readonly fixSequence: number | null;
  readonly latitude: number | null;
  readonly longitude: number | null;
  readonly acquiredAtMs: number | null;
  readonly receivedAtMs: number;
  readonly receivedMonotonicMs: number;
  readonly fixAgeUpperBoundMs: number | null;
  readonly validity: PositionValidity;
  readonly freshness: PositionFreshness;
  readonly accuracyMeters: number | null;
  readonly altitudeMeters: number | null;
  readonly speedKmh: number | null;
  readonly headingDegrees: number | null;
  readonly satelliteCount: number | null;
  readonly hdop: number | null;
}

export type PositionSourcePreference = 'automatic' | 'vehicle-node' | 'android-phone';
export type PositionSelectionState = 'live' | 'degraded' | 'historical' | 'unavailable' | 'conflicting';
export type PositionSelectionReason = 'preferred-source-available' | 'node-unqualified' |
  'node-disconnected' | 'node-fix-invalid' | 'node-fix-stale' | 'phone-unavailable' |
  'permission-denied' | 'source-conflict' | 'manual-selection' | 'no-eligible-fix';

export interface SelectedPositionV2 {
  readonly preference: PositionSourcePreference;
  readonly state: PositionSelectionState;
  readonly reason: PositionSelectionReason;
  readonly activeSource: 'android-gps' | 'meshcore-node-gps' | null;
  readonly live: PositionObservationV2 | null;
  readonly lastKnown: PositionObservationV2 | null;
  readonly transitionRevision: number;
  readonly evaluatedAtMonotonicMs: number;
}

export interface PositionReadPortV2 {
  getSnapshot(): SelectedPositionV2;
  subscribe(listener: (state: SelectedPositionV2) => void): () => void;
}

export const NODE_NAVIGATION_ENABLED = false as const;
export const AUTOMATIC_NODE_PREFERENCE_ENABLED = false as const;
export const NODE_POSITION_SHARING_ENABLED = false as const;
