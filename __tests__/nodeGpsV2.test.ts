import {androidPositionObservation, selectPositionV2} from '../src/location/PositionSourceCoordinator';
import {cachedNodeObservation, matchesLocalGpsReply, nodeGpsCommand, parseGpsDiag,
  parseGpsSettings, parseSelfGpsTelemetry} from '../src/meshcore/meshcoreGpsDiagnostics';
import {Buffer} from 'buffer';
import {compareCachedNodeWithPhone, correlateNodeGpsReports, serializeNodeGpsReports,
  type NodeGpsDiagnosticReport} from '../src/device/gps/nodeGpsDiagnostics';

const prefix = '010203040506';
const frame = [0x8b, 0, 1, 2, 3, 4, 5, 6, 1, 0x74, 1, 0, 1, 0x88,
  0xfa, 0x59, 0x30, 0x16, 0x40, 0x40, 0, 0, 100];
const text = (code: number, s: string) => [code, ...Buffer.from(s, 'ascii')];

test('diagnostics are exact local-only allowlisted requests', () => {
  expect(nodeGpsCommand('self-telemetry').bytes).toEqual([0x27, 0, 0, 0]);
  expect(nodeGpsCommand('gps-diag').bytes).toEqual([0x42, ...Buffer.from('gps diag')]);
  expect(() => nodeGpsCommand('gps on' as never)).toThrow();
  expect(nodeGpsCommand('settings').bytes).toEqual([0x28]);
});
test('strict self response identity and bounds', () => {
  expect(matchesLocalGpsReply(frame, 0x8b, prefix)).toBe(true);
  expect(matchesLocalGpsReply(frame, 0x8b, 'ffffffffffff')).toBe(false);
  expect(() => parseSelfGpsTelemetry(frame.slice(0, -1), prefix)).toThrow();
  expect(() => parseSelfGpsTelemetry([...frame, 1, 0xff], prefix)).toThrow();
  expect(() => parseSelfGpsTelemetry([...frame, ...frame.slice(12)], prefix)).toThrow();
});
test('cached coordinates remain unknown even after repeated identical responses', () => {
  const gps = parseSelfGpsTelemetry(frame, prefix)!;
  expect(gps.latitude).toBeLessThan(0);
  expect(gps.longitude).toBeGreaterThan(0);
  expect(gps.altitudeMeters).toBe(1);
  const first = cachedNodeObservation(gps, 1, 1000, 20);
  const next = cachedNodeObservation(gps, 1, 2000, 1020);
  for (const fix of [first, next]) {
    expect(fix).toMatchObject({source: 'meshcore-node-telemetry', validity: 'unknown',
      freshness: 'unknown', acquiredAtMs: null, fixAgeUpperBoundMs: null,
      accuracyMeters: null, speedKmh: null, headingDegrees: null});
  }
});
test('diagnostics are strict and independent of coordinates', () => {
  expect(parseGpsSettings(text(0x15, 'gps:1'))).toBe(true);
  expect(parseGpsSettings(text(0x15, 'foo:1'))).toBeNull();
  expect(() => parseGpsSettings(text(0x15, 'gps:1,gps:0'))).toThrow();
  expect(parseGpsDiag(text(0x1d, 'req:1 en:1 sat:7 fix:1 fa:40'))).toMatchObject({fixValid: true, fixAgeMs: 40, satellites: 7});
  expect(parseGpsDiag(text(0x1d, 'en:1 sat:0 fix:0 fa:never')).fixAgeMs).toBeNull();
  expect(() => parseGpsDiag(text(0x1d, 'en:1 fix:1 fix:0'))).toThrow();
  expect(() => parseGpsDiag(text(0x1d, 'en:1 fix:2'))).toThrow();
});
const android = androidPositionObservation({latitude: -37, longitude: 145,
  timestampMs: 1000, nativeVerified: true}, 7, 1000, 200);
const choose = (wall: number, monotonic: number, generation = 7,
  preference: 'automatic' | 'vehicle-node' | 'android-phone' = 'android-phone') =>
  selectPositionV2({preference, android, historical: android, generation, revision: generation, wall, monotonic});
test('canonical Android projection ages out, disconnect invalidates, future clock fails closed', () => {
  expect(choose(1200, 400).live?.source).toBe('android-gps');
  expect(choose(7000, 6200).state).toBe('historical');
  expect(choose(1100, 6200).live).toBeNull();
  expect(choose(999, 400).live).toBeNull();
  expect(choose(1200, 400, 8).live).toBeNull();
  expect(choose(1200, 400, 7, 'vehicle-node').live).toBeNull();
  expect(choose(1200, 400, 7, 'automatic').live?.source).toBe('android-gps');
});
test('no node or fabricated native provenance can enter selected live position', () => {
  const node = cachedNodeObservation(parseSelfGpsTelemetry(frame, prefix)!, 7, 1000, 200);
  for (const evidence of ['node-atomic-fix', 'node-correlated-observation', 'node-cached-telemetry'] as const) {
    const selected = selectPositionV2({preference: 'automatic',
      android: {...node, source: 'meshcore-node-gps', evidence, validity: 'valid',
        acquiredAtMs: 1000, fixAgeUpperBoundMs: 0, freshness: 'live'},
      historical: node, generation: 7, revision: 7, wall: 1001, monotonic: 201});
    expect(selected.live).toBeNull(); expect(selected.lastKnown).toBeNull();
  }
  expect(androidPositionObservation({latitude: -37, longitude: 145, timestampMs: 1000},
    7, 1000, 200).acquiredAtMs).toBeNull();
});

function report(probe: NodeGpsDiagnosticReport['probe'], start: number,
  changes: Partial<NodeGpsDiagnosticReport> = {}): NodeGpsDiagnosticReport {
  return {schema: 'bushmesh-node-gps-diagnostic-v1', probe, generation: 7, model: 'fixture',
    firmwareRelease: 'fixture', firmwareBuild: 'fixture', companionProtocolVersion: 14,
    requestedAtMs: start + 1000, receivedAtMs: start + 1010, requestMonotonicMs: start,
    receivedMonotonicMs: start + 10, elapsedMs: 10, outcome: 'observed', responseBytes: 19,
    gpsEnabled: null, coordinatesPresent: probe === 'self-telemetry' ? true : null,
    coordinatesChanged: null, diagnostic: probe === 'gps-diag' ?
      parseGpsDiag(text(0x1d, 'req:1 en:1 sat:7 fix:1 fa:40 ub:100 ok:10 bc:1 sc:0')) : null,
    phoneComparison: null, coordinateValidity: 'unknown', coordinateAcquiredAtMs: null,
    coordinateFixAgeUpperBoundMs: null, navigationEligible: false, ...changes};
}
test('bracketed receiver status is not contemporaneous coordinate proof', () => {
  const before = report('gps-diag', 100);
  const telemetry = report('self-telemetry', 200);
  const after = report('gps-diag', 300);
  expect(correlateNodeGpsReports([before, telemetry, after])[0]).toMatchObject({
    status: 'bracketed-status-only', beforeReceiverFixAgeMs: 40, afterReceiverFixAgeMs: 40,
    coordinateValidity: 'unknown', coordinateFixAgeUpperBoundMs: null, navigationEligible: false});
  expect(correlateNodeGpsReports([before, telemetry, {...after, generation: 8}])[0].status).toBe('insufficient-evidence');
  expect(correlateNodeGpsReports([before, telemetry, report('gps-diag', 20000)])[0].status).toBe('insufficient-evidence');
  expect(correlateNodeGpsReports([before, telemetry, {...after,
    diagnostic: {...after.diagnostic!, uartBytes: 0}}])[0].status).toBe('receiver-discontinuity');
  expect(correlateNodeGpsReports([before, telemetry, {...after,
    diagnostic: {...after.diagnostic!, fixValid: false, fixAgeMs: 8000}}])[0].status).toBe('receiver-invalid-or-stale');
  expect(correlateNodeGpsReports([before, telemetry, {...after,
    diagnostic: {...after.diagnostic!, fixAgeMs: null}}])[0].status).toBe('receiver-age-unknown');
});
test('coarse phone comparison reports disagreement without treating cached node as live', () => {
  const near = cachedNodeObservation({latitude: -37, longitude: 145, altitudeMeters: 0}, 7, 1000, 200);
  const far = {...near, latitude: -38};
  expect(compareCachedNodeWithPhone(near, android, 1100, 300)).toMatchObject({separation: 'under-25m', comparisonIsLiveConflict: false});
  expect(compareCachedNodeWithPhone(far, android, 1100, 300)).toMatchObject({separation: 'over-100m', comparisonIsLiveConflict: false});
  expect(compareCachedNodeWithPhone(far, android, 7000, 6200).separation).toBe('unknown');
  expect(compareCachedNodeWithPhone(far, null, 1100, 300).separation).toBe('unknown');
});

test('export allowlist strips unexpected top-level and nested sensitive fields and cannot activate navigation', () => {
  const fixture = report('gps-diag', 100);
  const injected = {...fixture, model: '0123456789abcdef', privateKey: 'DO_NOT_EXPORT',
    latitude: -37.5, longitude: 145.1, rawBytes: [1, 2, 3], navigationEligible: true,
    diagnostic: {...fixture.diagnostic!, rawCli: 'SECRET', address: 'SECRET'},
    phoneComparison: {separation: 'under-25m', phoneFixAgeMs: 10,
      comparisonIsLiveConflict: true, latitude: 42}} as unknown as NodeGpsDiagnosticReport;
  const json = serializeNodeGpsReports([injected]);
  expect(json).not.toMatch(/DO_NOT_EXPORT|SECRET|latitude|longitude|rawBytes|privateKey|0123456789abcdef/);
  expect(JSON.parse(json).reports[0]).toMatchObject({
    model: null, coordinateValidity: 'unknown', coordinateAcquiredAtMs: null,
    coordinateFixAgeUpperBoundMs: null, navigationEligible: false,
    phoneComparison: {comparisonIsLiveConflict: false},
  });
  expect(JSON.parse(serializeNodeGpsReports(Array(30).fill(fixture))).reports).toHaveLength(24);
});
