import {TripStore, MAX_TRIP_POINTS, decodeTripArchive, tripDistance, tripSegments, type TripArchive} from '../src/convoy/navigation/tripStore';
import {mergeGpxImport} from '../src/convoy/navigation/waypoints';
import {buildBushMeshTrackGpx} from '../src/location/gpx';

const base = 1700000000000;
const fix = (seconds: number, latitude = -37) => ({latitude, longitude: 146.2, timestampMs: base + seconds * 1000, accuracyMeters: 8});
function memory(raw: string | null = null) {
  let saved = raw;
  const port = {loadConvoyTrips: async () => saved, saveConvoyTrips: jest.fn(async (v: string) => {saved = v; return true;})};
  return {port, store: new TripStore(port)};
}

test('native-only trip consent, segments, restart recovery and independent trips', async () => {
  const {port, store} = memory();
  await store.initialize();
  expect(await store.ingest(fix(0), true, base)).toBe(false);
  expect(await store.start('Alpine trip', base)).toBe(true);
  expect(await store.ingest(fix(0), false, base)).toBe(false);
  expect(await store.ingest({...fix(0), accuracyMeters: 100}, true, base)).toBe(false);
  expect(await store.ingest(fix(0), true, base + 16000)).toBe(false);
  expect(await store.ingest(fix(0), true, base)).toBe(true);
  expect(await store.ingest(fix(10, -37.001), true, base + 10000)).toBe(true);
  store.markGap();
  expect(await store.ingest(fix(20, -37.1), true, base + 20000)).toBe(true);
  const trip = store.getSnapshot().archive.trips[0];
  expect(tripSegments(trip)).toHaveLength(2);
  expect(tripDistance(trip)).toBeCloseTo(111.195, 1);
  expect(buildBushMeshTrackGpx(trip.points, {name: trip.name}).match(/<trkseg>/g)).toHaveLength(2);
  const restored = new TripStore(port);
  await restored.initialize();
  expect(restored.getSnapshot().archive.activeId).toBeNull();
  expect(restored.getSnapshot().archive.trips[0]).toEqual(trip);
  expect(await restored.ingest(fix(30), true, base + 30000)).toBe(false);
  expect(await restored.start('Second trip', base + 40000)).toBe(true);
  expect(await restored.stop()).toBe(true);
  expect(restored.getSnapshot().archive.trips).toHaveLength(2);
});

test('storage failure fences recording; corrupt restore does not overwrite evidence', async () => {
  const {store, port} = memory();
  await store.initialize();
  await store.start('Trip', base);
  port.saveConvoyTrips.mockResolvedValueOnce(false);
  expect(await store.ingest(fix(0), true, base)).toBe(false);
  expect(store.getSnapshot().ready).toBe(false);
  expect(store.getSnapshot().archive.trips[0].points).toHaveLength(0);
  const invalid = memory('{corrupt');
  await invalid.store.initialize();
  expect(await invalid.store.start('New', base)).toBe(false);
  expect(invalid.port.saveConvoyTrips).not.toHaveBeenCalled();
});

test('long 8 hour session bounds writes, bytes and retained projection without rolling deletion', async () => {
  const {store, port} = memory();
  await store.initialize();
  await store.start('8 hour run', base);
  const started = Date.now();
  for (let s = 0; s < 28800; s += 1) await store.ingest(fix(s, -37 + s * 0.0000001), true, base + s * 1000);
  const a = store.getSnapshot().archive;
  expect(a.trips[0].points).toHaveLength(960);
  expect(port.saveConvoyTrips).toHaveBeenCalledTimes(961);
  const serialized = JSON.stringify(a);
  expect(serialized.length).toBeLessThan(250000);
  expect(decodeTripArchive(serialized)).toEqual(a);
  console.info('TRIP_8H_MODEL', {callbacks: 28800, committedSamples: a.trips[0].points.length, bytes: serialized.length, elapsedMs: Date.now() - started});
}, 30000);

test('full archive stops without discarding prior samples', async () => {
  const points = Array.from({length: MAX_TRIP_POINTS - 1}, (_, i) => ({
    ...fix(i * 10), recordedAtMs: base + i * 10000, altitudeMeters: null, segmentStart: i === 0,
  }));
  const archive: TripArchive = {version: 1, activeId: null, selectedId: 'trip-1', trips: [{id: 'trip-1', name: 'Long', startedAtMs: base, points}]};
  const {store} = memory(JSON.stringify(archive));
  await store.initialize();
  await store.start('Next', base + 70000000);
  expect(await store.ingest(fix(70000), true, base + 70000000)).toBe(true);
  expect(await store.ingest(fix(70030), true, base + 70030000)).toBe(false);
  expect(store.getSnapshot().archive.activeId).toBeNull();
  expect(store.getSnapshot().archive.trips[0].points).toHaveLength(MAX_TRIP_POINTS - 1);
  expect(store.getSnapshot().archive.trips[1].points).toHaveLength(1);
});

test('GPX normalised import is all-or-nothing and preserves direct destination', () => {
  const before = {waypoints: [], destinationId: null};
  const raw = JSON.stringify({waypoints: [{latitude: -37, longitude: 146, name: 'Camp'}],
    routes: [{name: 'Reference', points: [{latitude: -37, longitude: 146}, {latitude: -37.1, longitude: 146.1}]}]});
  const after = mergeGpxImport(before, raw);
  expect(after.waypoints[0].name).toBe('Camp');
  expect(after.routes?.[0].points).toHaveLength(2);
  expect(after.destinationId).toBeNull();
  expect(() => mergeGpxImport(before, JSON.stringify({waypoints: [{latitude: -37, longitude: 146}], routes: [{points: [{latitude: 0, longitude: 190}]}]}))).toThrow();
  expect(before.waypoints).toHaveLength(0);
});
