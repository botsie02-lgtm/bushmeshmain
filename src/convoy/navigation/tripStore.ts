import {NativeModules, Platform} from 'react-native';
import type {BushMeshLocationFix} from '../../location/positionPlanner';
import type {BushMeshTrackPoint} from '../../location/TrackRecorder';
import {directTo, validNavigationCoordinate} from './waypoints';

export const MAX_TRIPS = 12;
export const MAX_TRIP_POINTS = 6000;
export const MAX_TRIP_BYTES = 1800000;
export type TripPoint = BushMeshTrackPoint & {segmentStart: boolean};
export type SavedTrip = {id: string; name: string; startedAtMs: number; points: TripPoint[]};
export type TripArchive = {version: 1; activeId: string | null; selectedId: string | null; trips: SavedTrip[]};
type Port = {loadConvoyTrips(): Promise<string | null>; saveConvoyTrips(raw: string): Promise<boolean>};
type Snapshot = {archive: TripArchive; ready: boolean; busy: boolean; error: string};
const empty = (): TripArchive => ({version: 1, activeId: null, selectedId: null, trips: []});
const goodName = (name: unknown): name is string => typeof name === 'string' && !!name.trim() &&
  name.length <= 80 && !Array.from(name).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);
const timestamp = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 8640000000000000;
export function decodeTripArchive(raw: string): TripArchive {
  if (raw.length > MAX_TRIP_BYTES) throw new Error('Trip archive capacity exceeded.');
  const a = JSON.parse(raw) as TripArchive;
  if (!a || a.version !== 1 || !Array.isArray(a.trips) || a.trips.length > MAX_TRIPS) throw new Error('Invalid trip archive.');
  const ids = new Set<string>();
  let count = 0;
  const trips = a.trips.map(t => {
    if (!t || typeof t.id !== 'string' || !/^trip-[0-9]+$/.test(t.id) || ids.has(t.id) ||
        !goodName(t.name) || !timestamp(t.startedAtMs) || !Array.isArray(t.points)) throw new Error('Invalid saved trip.');
    ids.add(t.id);
    count += t.points.length;
    if (count > MAX_TRIP_POINTS) throw new Error('Trip point capacity exceeded.');
    let last = -1;
    const points = t.points.map(p => {
      if (!validNavigationCoordinate(p) || !timestamp(p.timestampMs) || p.timestampMs < t.startedAtMs ||
          p.recordedAtMs !== p.timestampMs || p.timestampMs <= last ||
          typeof p.segmentStart !== 'boolean' || (last < 0 && !p.segmentStart) ||
          typeof p.accuracyMeters !== 'number' || !Number.isFinite(p.accuracyMeters) ||
          p.accuracyMeters < 0 || p.accuracyMeters > 50 ||
          (p.altitudeMeters != null && !Number.isFinite(p.altitudeMeters))) throw new Error('Invalid saved GPS sample.');
      last = p.timestampMs;
      return {latitude: p.latitude, longitude: p.longitude, timestampMs: last, recordedAtMs: last,
        accuracyMeters: p.accuracyMeters, altitudeMeters: p.altitudeMeters ?? null, segmentStart: p.segmentStart};
    });
    return {id: t.id, name: t.name, startedAtMs: t.startedAtMs, points};
  });
  for (const id of [a.activeId, a.selectedId]) if (id !== null && !ids.has(id)) throw new Error('Invalid trip selection.');
  return {version: 1, activeId: a.activeId, selectedId: a.selectedId, trips};
}
export function tripDistance(trip: SavedTrip): number {
  return trip.points.reduce((sum, p, i) => i && !p.segmentStart ? sum + directTo(trip.points[i - 1], p).distanceMeters : sum, 0);
}
export function tripSegments(trip: SavedTrip): TripPoint[][] {
  const segments: TripPoint[][] = [];
  for (const point of trip.points) {
    if (point.segmentStart || !segments.length) segments.push([]);
    segments[segments.length - 1].push(point);
  }
  return segments;
}

/** Separate protected archive. Only the canonical native GPS callback feeds it.
 * No radio calls, GPS start/stop, simulated replay, or legacy trail migration. */
export class TripStore {
  private view: Snapshot = {archive: empty(), ready: false, busy: false, error: ''};
  private load: Promise<void> | null = null;
  private listeners = new Set<() => void>();
  private nextSegment = true;
  constructor(private readonly port: Partial<Port> | null) {}
  getSnapshot = () => this.view;
  subscribe = (fn: () => void) => {this.listeners.add(fn); return () => {this.listeners.delete(fn);};};
  private publish(patch: Partial<Snapshot>) {this.view = {...this.view, ...patch}; this.listeners.forEach(fn => fn());}
  initialize() {
    if (this.load) return this.load;
    this.load = Promise.resolve().then(async () => {
      if (!this.port?.loadConvoyTrips || !this.port.saveConvoyTrips) throw new Error('Protected trip storage unavailable.');
      const raw = await this.port.loadConvoyTrips();
      const archive = raw === null ? empty() : decodeTripArchive(raw);
      // Restore saved samples but never silently resume after process death.
      this.publish({archive: {...archive, activeId: null}, ready: true,
        error: archive.activeId ? 'Recovered last committed samples. Recording stopped after restart.' : ''});
    }).catch(() => this.publish({ready: false, error: 'Trip restore failed. Existing protected storage retained.'}));
    return this.load;
  }
  async change(edit: (a: TripArchive) => TripArchive): Promise<boolean> {
    await this.initialize();
    if (!this.view.ready || this.view.busy) return false;
    let archive: TripArchive, raw: string;
    try {raw = JSON.stringify(edit(this.view.archive)); archive = decodeTripArchive(raw);}
    catch (e) {this.publish({error: e instanceof Error ? e.message : 'Invalid trip.'}); return false;}
    this.publish({busy: true, error: ''});
    try {
      if (!await this.port!.saveConvoyTrips!(raw)) throw new Error('Not committed.');
      this.publish({archive, busy: false});
      return true;
    } catch {
      this.publish({ready: false, busy: false, error: 'Trip write not confirmed. Recording suspended; restart to recover last durable snapshot.'});
      return false;
    }
  }
  start(name: string, now = Date.now()) {
    return this.change(a => {
      if (a.activeId) throw new Error('Stop the current trip first.');
      if (!goodName(name)) throw new Error('Enter a valid trip name.');
      if (a.trips.length >= MAX_TRIPS || a.trips.reduce((n,t) => n + t.points.length, 0) >= MAX_TRIP_POINTS) throw new Error('Trip archive full. Export and remove a trip.');
      let n = 1; while (a.trips.some(t => t.id === 'trip-' + n)) n += 1;
      const id = 'trip-' + n;
      this.nextSegment = true;
      return {...a, activeId: id, selectedId: id, trips: [...a.trips, {id, name: name.trim(), startedAtMs: now, points: []}]};
    });
  }
  stop() {return this.change(a => ({...a, activeId: null}));}
  markGap() {this.nextSegment = true;}
  select(id: string) {return this.change(a => ({...a, selectedId: id}));}
  remove(id: string) {
    return this.change(a => {
      if (a.activeId === id) throw new Error('Stop recording before removing.');
      return {...a, selectedId: a.selectedId === id ? null : a.selectedId, trips: a.trips.filter(t => t.id !== id)};
    });
  }
  ingest(fix: BushMeshLocationFix, nativeVerified: boolean, now = Date.now()): Promise<boolean> {
    const a = this.view.archive;
    if (!nativeVerified || !this.view.ready || this.view.busy || !a.activeId ||
        !validNavigationCoordinate(fix) || !timestamp(fix.timestampMs) ||
        fix.timestampMs > now || now - fix.timestampMs > 15000 ||
        typeof fix.accuracyMeters !== 'number' || !Number.isFinite(fix.accuracyMeters) ||
        fix.accuracyMeters < 0 || fix.accuracyMeters > 50) return Promise.resolve(false);
    const t = a.trips.find(x => x.id === a.activeId)!;
    const last = t.points[t.points.length - 1];
    if (fix.timestampMs < t.startedAtMs || (last && fix.timestampMs - last.timestampMs < 10000)) return Promise.resolve(false);
    const gap = this.nextSegment || !last || fix.timestampMs - last.timestampMs > 60000;
    if (last && !gap && directTo(last, fix).distanceMeters < 10 && fix.timestampMs - last.timestampMs < 30000) return Promise.resolve(false);
    if (a.trips.reduce((n,x) => n + x.points.length, 0) >= MAX_TRIP_POINTS) {
      return this.stop().then(() => {this.publish({error: 'Trip capacity reached. Recording stopped; saved samples retained.'}); return false;});
    }
    const p: TripPoint = {latitude: fix.latitude, longitude: fix.longitude, timestampMs: fix.timestampMs,
      recordedAtMs: fix.timestampMs, accuracyMeters: fix.accuracyMeters, altitudeMeters: fix.altitudeMeters ?? null, segmentStart: gap};
    this.nextSegment = false;
    return this.change(current => {
      if (current.activeId !== t.id) throw new Error('Recording changed.');
      return {...current, trips: current.trips.map(x => x.id === t.id ? {...x, points: [...x.points, p]} : x)};
    });
  }
}
export const tripStore = new TripStore(Platform.OS === 'android' ? NativeModules.BushMeshPersistence ?? null : null);
