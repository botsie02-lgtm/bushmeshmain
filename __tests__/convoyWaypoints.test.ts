import {addWaypoint, decodeWaypoints, directTo, freshGuidanceFix, MAX_WAYPOINTS, removeWaypoint, renameWaypoint} from '../src/convoy/navigation/waypoints';
import {WaypointStore} from '../src/convoy/navigation/waypointStore';

const empty = () => ({waypoints: [], destinationId: null});
const point = {latitude: -37.1, longitude: 146.6};
const fix = {...point, receivedAtMs: 10000, headingDegrees: null, accuracyMeters: 12};

describe('local Convoy waypoint model', () => {
  test('save, rename, select and remove without mutating prior state', () => {
    const added = addWaypoint(empty(), point);
    const id = added.waypoints[0].id;
    const selected = {...renameWaypoint(added, id, 'Alpine camp'), destinationId: id};
    expect(decodeWaypoints(JSON.parse(JSON.stringify(selected)))).toEqual(selected);
    expect(added.waypoints[0].name).toBe('Waypoint 1');
    expect(removeWaypoint(selected, id)).toEqual(empty());
  });
  test('reject invalid coordinates, duplicated IDs, invalid selection, controls and capacity', () => {
    const added = addWaypoint(empty(), point);
    const w = added.waypoints[0];
    expect(() => addWaypoint(empty(), {latitude: NaN, longitude: 0})).toThrow();
    expect(() => addWaypoint(empty(), {latitude: 0, longitude: 181})).toThrow();
    expect(() => decodeWaypoints({...added, waypoints: [w, w]})).toThrow();
    expect(() => decodeWaypoints({...added, destinationId: 'absent'})).toThrow();
    expect(() => renameWaypoint(added, w.id, '')).toThrow();
    expect(() => renameWaypoint(added, w.id, 'Bad\nname')).toThrow();
    let state = added;
    for (let i = 1; i < MAX_WAYPOINTS; i += 1) state = addWaypoint(state, point);
    expect(() => addWaypoint(state, point)).toThrow();
  });
  test('great-circle distance, true bearing, antimeridian and coincident coordinates', () => {
    const east = directTo({latitude: 0, longitude: 0}, {latitude: 0, longitude: 1});
    expect(east.distanceMeters).toBeCloseTo(111195.08, 1);
    expect(east.bearingDegrees).toBeCloseTo(90, 6);
    expect(directTo({latitude: 0, longitude: 179.9}, {latitude: 0, longitude: -179.9}).distanceMeters).toBeCloseTo(22239.016, 1);
    expect(directTo(point, point)).toEqual({distanceMeters: 0, bearingDegrees: null});
  });
  test('stale, future, missing and inaccurate fixes cannot generate active guidance', () => {
    expect(freshGuidanceFix(fix, 10000)).toBe(true);
    expect(freshGuidanceFix(fix, 25001)).toBe(false);
    expect(freshGuidanceFix(fix, 9999)).toBe(false);
    expect(freshGuidanceFix({...fix, accuracyMeters: 101}, 10000)).toBe(false);
    expect(freshGuidanceFix({...fix, accuracyMeters: null}, 10000)).toBe(false);
    expect(freshGuidanceFix(null, 10000)).toBe(false);
  });
});

describe('local Convoy waypoint durable commit', () => {
  test('waits for acknowledged write, restores and never alters Radio state', async () => {
    let serialized: string | null = null;
    let finish!: (value: boolean) => void;
    const save = jest.fn((raw: string) => new Promise<boolean>(resolve => {
      finish = result => {if (result) serialized = raw; resolve(result);};
    }));
    const port = {loadConvoyWaypoints: async () => serialized, saveConvoyWaypoints: save};
    const store = new WaypointStore(port);
    await store.initialize();
    const writing = store.change(s => addWaypoint(s, point));
    await Promise.resolve();
    expect(store.getSnapshot().busy).toBe(true);
    expect(store.getSnapshot().state.waypoints).toHaveLength(0);
    expect(await store.change(s => addWaypoint(s, point))).toBe(false);
    finish(true);
    expect(await writing).toBe(true);
    expect(store.getSnapshot().state.waypoints).toHaveLength(1);
    const restored = new WaypointStore(port);
    await restored.initialize();
    expect(restored.getSnapshot().state).toEqual(store.getSnapshot().state);
    expect(save).toHaveBeenCalledTimes(1);
  });
  test('invalid restore fences edits; no destructive reset', async () => {
    const save = jest.fn(async () => true);
    const store = new WaypointStore({loadConvoyWaypoints: async () => '{broken', saveConvoyWaypoints: save});
    await store.initialize();
    expect(store.getSnapshot().ready).toBe(false);
    expect(await store.change(s => addWaypoint(s, point))).toBe(false);
    expect(save).not.toHaveBeenCalled();
  });
  test('failed write retains acknowledged state and blocks further edits', async () => {
    const save = jest.fn(async () => false);
    const store = new WaypointStore({loadConvoyWaypoints: async () => null, saveConvoyWaypoints: save});
    await store.initialize();
    expect(await store.change(s => addWaypoint(s, point))).toBe(false);
    expect(store.getSnapshot().state).toEqual(empty());
    expect(store.getSnapshot().ready).toBe(false);
    expect(await store.change(s => addWaypoint(s, point))).toBe(false);
    expect(save).toHaveBeenCalledTimes(1);
  });
});
