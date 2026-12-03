import type {GpsDiag, NodeGpsProbe} from '../../meshcore/meshcoreGpsDiagnostics';
import type {PositionObservationV2} from '../../location/positionSourceContracts';
import {freshAndroidObservation} from '../../location/PositionSourceCoordinator';

export type PhoneSeparationBand = 'under-25m' | '25-to-100m' | 'over-100m' | 'unknown';
export interface DiagnosticPhoneComparison {
  readonly separation: PhoneSeparationBand;
  readonly phoneFixAgeMs: number | null;
  // Cached node coordinates are not a second independently eligible live fix.
  readonly comparisonIsLiveConflict: false;
}

/** Redacted diagnostic comparison only. Never synthesizes GPS measurements. */
export function compareCachedNodeWithPhone(node: PositionObservationV2,
  phone: PositionObservationV2 | null, wall: number, mono: number): DiagnosticPhoneComparison {
  const unknown: DiagnosticPhoneComparison = {separation: 'unknown',
    phoneFixAgeMs: null, comparisonIsLiveConflict: false};
  if (node.source !== 'meshcore-node-telemetry' || !phone ||
      node.latitude === null || node.longitude === null ||
      !Number.isFinite(node.latitude) || Math.abs(node.latitude) > 90 ||
      !Number.isFinite(node.longitude) || Math.abs(node.longitude) > 180) return unknown;
  const fresh = freshAndroidObservation(phone, phone.sessionGeneration, wall, mono);
  if (!fresh || fresh.latitude === null || fresh.longitude === null ||
      fresh.acquiredAtMs === null || fresh.fixAgeUpperBoundMs === null) return unknown;
  const rad = Math.PI / 180;
  const a = Math.sin((fresh.latitude - node.latitude) * rad / 2) ** 2 +
    Math.cos(node.latitude * rad) * Math.cos(fresh.latitude * rad) *
    Math.sin((fresh.longitude - node.longitude) * rad / 2) ** 2;
  const distance = 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(a)));
  return {separation: distance < 25 ? 'under-25m' : distance <= 100 ? '25-to-100m' : 'over-100m',
    phoneFixAgeMs: Math.max(wall - fresh.acquiredAtMs,
      fresh.fixAgeUpperBoundMs + mono - fresh.receivedMonotonicMs), comparisonIsLiveConflict: false};
}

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
  /** JS observation time, not timestamp of physical BLE arrival or acquisition. */
  readonly receivedAtMs: number | null;
  readonly requestMonotonicMs: number;
  readonly receivedMonotonicMs: number | null;
  readonly elapsedMs: number;
  readonly outcome: 'observed' | 'unsupported' | 'deferred' | 'unavailable' | 'rejected';
  readonly responseBytes: number | null;
  readonly gpsEnabled: boolean | null;
  readonly coordinatesPresent: boolean | null;
  readonly coordinatesChanged: boolean | null;
  readonly diagnostic: GpsDiag | null;
  readonly phoneComparison: DiagnosticPhoneComparison | null;
  readonly coordinateValidity: 'unknown';
  readonly coordinateAcquiredAtMs: null;
  readonly coordinateFixAgeUpperBoundMs: null;
  readonly navigationEligible: false;
}

export type NodeGpsCorrelation = {
  readonly telemetryReportIndex: number;
  readonly generation: number;
  readonly beforeReportIndex: number | null;
  readonly afterReportIndex: number | null;
  readonly beforeFixValid: boolean | null;
  readonly afterFixValid: boolean | null;
  readonly beforeReceiverFixAgeMs: number | null;
  readonly afterReceiverFixAgeMs: number | null;
  readonly status: 'bracketed-status-only' | 'receiver-discontinuity' |
    'receiver-invalid-or-stale' | 'receiver-age-unknown' | 'insufficient-evidence';
  readonly coordinateValidity: 'unknown';
  readonly coordinateFixAgeUpperBoundMs: null;
  readonly navigationEligible: false;
};

export const DIAGNOSTIC_BRACKET_WINDOW_MS = 15_000;
const sameBinding = (a: NodeGpsDiagnosticReport, b: NodeGpsDiagnosticReport) =>
  a.generation === b.generation && a.model === b.model && a.firmwareRelease === b.firmwareRelease &&
  a.firmwareBuild === b.firmwareBuild && a.companionProtocolVersion === b.companionProtocolVersion;

function receiverDiscontinuity(a: GpsDiag, b: GpsDiag): boolean {
  // Counter reset/wrap and provider start/stop changes invalidate association.
  return (['uartBytes', 'checksumOk', 'checksumBad'] as const).some(key =>
    a[key] !== null && b[key] !== null && b[key]! < a[key]!) ||
    (['beginCount', 'stopCount'] as const).some(key =>
      a[key] !== null && b[key] !== null && b[key] !== a[key]);
}

/** Associate nearby before/after receiver reports without claiming an atomic fix.
 * A matching report sequence cannot prove cached coordinate acquisition time. */
export function correlateNodeGpsReports(reports: readonly NodeGpsDiagnosticReport[]): NodeGpsCorrelation[] {
  const result: NodeGpsCorrelation[] = [];
  reports.forEach((telemetry, index) => {
    if (telemetry.probe !== 'self-telemetry' || telemetry.outcome !== 'observed' ||
        telemetry.coordinatesPresent !== true || telemetry.receivedMonotonicMs === null) return;
    const eligible = (report: NodeGpsDiagnosticReport) => report.probe === 'gps-diag' &&
      report.outcome === 'observed' && report.diagnostic !== null &&
      report.receivedMonotonicMs !== null && sameBinding(report, telemetry);
    let beforeIndex: number | null = null, afterIndex: number | null = null;
    for (let i = index - 1; i >= 0; i--) {
      const r = reports[i];
      if (!sameBinding(r, telemetry) || r.outcome === 'rejected' || r.outcome === 'unavailable') break;
      if (eligible(r) && r.receivedMonotonicMs! <= telemetry.requestMonotonicMs &&
          telemetry.requestMonotonicMs - r.receivedMonotonicMs! <= DIAGNOSTIC_BRACKET_WINDOW_MS) {
        beforeIndex = i; break;
      }
    }
    for (let i = index + 1; i < reports.length; i++) {
      const r = reports[i];
      if (!sameBinding(r, telemetry) || r.outcome === 'rejected' || r.outcome === 'unavailable') break;
      if (eligible(r) && r.requestMonotonicMs >= telemetry.receivedMonotonicMs &&
          r.requestMonotonicMs - telemetry.receivedMonotonicMs <= DIAGNOSTIC_BRACKET_WINDOW_MS) {
        afterIndex = i; break;
      }
    }
    const before = beforeIndex === null ? null : reports[beforeIndex].diagnostic;
    const after = afterIndex === null ? null : reports[afterIndex].diagnostic;
    let status: NodeGpsCorrelation['status'] = 'insufficient-evidence';
    if (before && after) {
      if (receiverDiscontinuity(before, after)) status = 'receiver-discontinuity';
      else if (before.fixValid === false || after.fixValid === false ||
        before.enabled === false || after.enabled === false ||
        (before.fixAgeMs !== null && before.fixAgeMs > 5000) ||
        (after.fixAgeMs !== null && after.fixAgeMs > 5000)) status = 'receiver-invalid-or-stale';
      else if (before.fixValid !== true || after.fixValid !== true ||
        before.fixAgeMs === null || after.fixAgeMs === null) status = 'receiver-age-unknown';
      else status = 'bracketed-status-only';
    }
    result.push({telemetryReportIndex: index, generation: telemetry.generation,
      beforeReportIndex: beforeIndex, afterReportIndex: afterIndex,
      beforeFixValid: before?.fixValid ?? null, afterFixValid: after?.fixValid ?? null,
      beforeReceiverFixAgeMs: before?.fixAgeMs ?? null, afterReceiverFixAgeMs: after?.fixAgeMs ?? null,
      status, coordinateValidity: 'unknown', coordinateFixAgeUpperBoundMs: null, navigationEligible: false});
  });
  return result;
}
