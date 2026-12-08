/* eslint-env jest */
/* Independent probes run only in the pinned Worker 4 candidate checkout. */
const {
  androidPositionObservation,
  freshAndroidObservation,
  selectPositionV2,
} = require('../../../src/location/PositionSourceCoordinator');
const {
  cachedNodeObservation,
  matchesLocalGpsReply,
  nodeGpsCommand,
  parseSelfGpsTelemetry,
} = require('../../../src/meshcore/meshcoreGpsDiagnostics');

const wall = 100000;
const mono = 2000;
const good = androidPositionObservation({
  latitude: -37.1, longitude: 146.4, timestampMs: wall - 100,
  accuracyMeters: 5, nativeVerified: true,
}, 2, wall, mono);

test('monotonic ageing prevents wall-clock rollback from refreshing an observation', () => {
  expect(freshAndroidObservation(good, 2, wall, mono)).not.toBeNull();
  expect(freshAndroidObservation(good, 2, wall - 50, mono + 5001)).toBeNull();
  expect(freshAndroidObservation(good, 2, wall, mono - 1)).toBeNull();
  expect(freshAndroidObservation(good, 3, wall, mono)).toBeNull();
});

test('future source clock and missing native provenance cannot become live', () => {
  const future = androidPositionObservation({
    latitude: -37.1, longitude: 146.4, timestampMs: wall + 1000,
    nativeVerified: true,
  }, 2, wall, mono);
  const unverified = androidPositionObservation({
    latitude: -37.1, longitude: 146.4, timestampMs: wall,
  }, 2, wall, mono);
  expect(freshAndroidObservation(future, 2, wall, mono)).toBeNull();
  expect(freshAndroidObservation(unverified, 2, wall, mono)).toBeNull();
});

test('cached vehicle-node coordinates cannot become a live Android observation', () => {
  const node = cachedNodeObservation({
    latitude: -37.3, longitude: 146.6, altitudeMeters: 700,
  }, 2, wall, mono);
  expect(node.acquiredAtMs).toBeNull();
  expect(node.fixAgeUpperBoundMs).toBeNull();
  expect(freshAndroidObservation(node, 2, wall, mono)).toBeNull();
  const result = selectPositionV2({
    preference: 'vehicle-node', android: node, historical: node,
    generation: 2, revision: 1, wall, monotonic: mono,
  });
  expect(result.activeSource).toBeNull();
  expect(result.live).toBeNull();
  expect(result.lastKnown).toBeNull();
});

test('self telemetry reply must match local identity and framing', () => {
  const prefix = '010203040506';
  const reply = [0x8b, 0, 1, 2, 3, 4, 5, 6];
  expect(nodeGpsCommand('self-telemetry').bytes).toEqual([0x27, 0, 0, 0]);
  expect(matchesLocalGpsReply(reply, 0x8b, prefix)).toBe(true);
  expect(matchesLocalGpsReply(reply, 0x8b, '010203040507')).toBe(false);
  expect(matchesLocalGpsReply([0x8b, 1, ...reply.slice(2)], 0x8b, prefix)).toBe(false);
  expect(() => parseSelfGpsTelemetry([...reply, 1, 0x88, 0], prefix)).toThrow();
});
