import type {GpsDiag, NodeGpsProbe} from '../../meshcore/meshcoreGpsDiagnostics';

/** Strict allowlist. No raw payload, coordinates, public key, BLE address/PIN or CLI text. */
export interface NodeGpsDiagnosticReport {
  readonly schema: 'bushmesh-node-gps-diagnostic-v1';
  readonly probe: NodeGpsProbe;
  readonly generation: number;
  readonly model: string | null;
  readonly firmwareRelease: string | null;
  readonly firmwareBuild: string | null;
  readonly companionProtocolVersion: number | null;
  readonly requestedAtMs: number;
  readonly receivedAtMs: number | null;
  readonly elapsedMs: number;
  readonly outcome: 'observed' | 'unsupported' | 'deferred' | 'unavailable' | 'rejected';
  readonly responseBytes: number | null;
  readonly gpsEnabled: boolean | null;
  readonly coordinatesPresent: boolean | null;
  readonly coordinatesChanged: boolean | null;
  readonly diagnostic: GpsDiag | null;
  readonly coordinateValidity: 'unknown';
  readonly coordinateAcquiredAtMs: null;
  readonly coordinateFixAgeUpperBoundMs: null;
  readonly navigationEligible: false;
}
