import {androidPositionObservation, selectPositionV2} from '../src/location/PositionSourceCoordinator';
import {cachedNodeObservation, matchesLocalGpsReply, nodeGpsCommand, parseGpsDiag,
  parseGpsSettings, parseSelfGpsTelemetry} from '../src/meshcore/meshcoreGpsDiagnostics';
import {Buffer} from 'buffer';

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
