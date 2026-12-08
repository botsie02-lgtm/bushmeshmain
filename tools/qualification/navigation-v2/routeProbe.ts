import {
  BushMeshRoutePlan,
  BushMeshRouteRequest,
  routeCoveragePoints,
  validateRouteRequest,
} from '../../../src/navigation/offlineRouting';
import {calculateRouteProgress} from '../../../src/navigation/routeProgress';
import {distanceMeters} from '../../../src/convoy/convoy';

// Independent adversarial probes, intentionally excluded from ordinary Jest discovery.
// Run via the qualification workflow; a genuine counterexample is a failure.
const start = {latitude: -37.1, longitude: 146.4};
const far = {latitude: -37.1, longitude: 146.5};

test('sparse route coverage does not skip more than the maximum sample spacing', () => {
  const points = routeCoveragePoints([start, far], 2000);
  expect(points[0]).toEqual(start);
  expect(points[points.length - 1]).toEqual(far);
  for (let i = 1; i < points.length; i++) {
    expect(distanceMeters(points[i - 1], points[i])).toBeLessThanOrEqual(2001);
  }
});

test('a loop returning near the start must not report arrival at its start', () => {
  const geometry = [start, far, {latitude: -37.09, longitude: 146.5},
    {latitude: -37.09, longitude: 146.4},
    {latitude: -37.1001, longitude: 146.4}];
  const plan: BushMeshRoutePlan = {
    id: 'loop', engineId: 'fixture', engineVersion: '1', createdAtMs: 1,
    profile: 'car', geometry, maneuvers: [], distanceMeters: 20000,
    estimatedDurationSeconds: null, sourceDataVersion: 'synthetic',
  };
  expect(calculateRouteProgress(plan, start, {horizontalAccuracyMeters: 5}).status)
    .not.toBe('arrived');
});

test('runtime avoidance value outside the supported union fails closed', () => {
  const request = {
    start, destination: far, via: [], profile: 'car',
    avoid: ['unsupported-runtime-value'],
  } as unknown as BushMeshRouteRequest;
  expect(() => validateRouteRequest(request)).toThrow();
});
