import {NativeModules, Platform} from 'react-native';
import {decodeWaypoints, type WaypointState} from './waypoints';

type WaypointPort = {
  loadConvoyWaypoints(): Promise<string | null>;
  saveConvoyWaypoints(serialized: string): Promise<boolean>;
};
export type WaypointSnapshot = {state: WaypointState; ready: boolean; busy: boolean; error: string};
const empty = (): WaypointState => ({waypoints: [], destinationId: null});

/** One local writer, separate from Radio history, device preferences and track storage.
 * A failed or uncertain write fences subsequent edits until process restart. */
export class WaypointStore {
  private snapshot: WaypointSnapshot = {state: empty(), ready: false, busy: false, error: ''};
  private loading: Promise<void> | null = null;
  private initialized = false;
  private listeners = new Set<() => void>();
  constructor(private readonly port: Partial<WaypointPort> | null) {}
  getSnapshot = (): WaypointSnapshot => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {this.listeners.delete(listener);};
  };
  private publish(patch: Partial<WaypointSnapshot>) {
    this.snapshot = {...this.snapshot, ...patch};
    this.listeners.forEach(fn => fn());
  }
  initialize(): Promise<void> {
    if (this.loading) return this.loading;
    if (this.initialized) return Promise.resolve();
    this.initialized = true;
    if (!this.port?.loadConvoyWaypoints || !this.port.saveConvoyWaypoints) {
      this.publish({error: 'Protected waypoint storage unavailable.'});
      return Promise.resolve();
    }
    this.loading = Promise.resolve().then(async () => {
      const raw = await this.port!.loadConvoyWaypoints!();
      if (raw !== null && raw.length > 131072) throw new Error('Waypoint capacity exceeded.');
      const value = raw === null ? {version: 1, ...empty()} : JSON.parse(raw);
      if (value?.version !== 1) throw new Error('Unsupported waypoint storage.');
      this.publish({state: decodeWaypoints(value), ready: true});
    }).catch(() => {
      this.publish({ready: false, error: 'Saved waypoints could not be verified. Existing storage retained.'});
    }).finally(() => {this.loading = null;});
    return this.loading;
  }
  async change(update: (current: WaypointState) => WaypointState): Promise<boolean> {
    await this.initialize();
    if (!this.snapshot.ready || this.snapshot.busy) return false;
    let state: WaypointState;
    let serialized: string;
    try {
      state = decodeWaypoints(update(this.snapshot.state));
      serialized = JSON.stringify({version: 1, ...state});
      if (serialized.length > 131072) throw new Error('Waypoint capacity exceeded.');
    } catch (error) {
      this.publish({error: error instanceof Error ? error.message : 'Invalid waypoint change.'});
      return false;
    }
    this.publish({busy: true, error: ''});
    try {
      if (!await this.port!.saveConvoyWaypoints!(serialized)) throw new Error('Not saved.');
      this.publish({state, busy: false});
      return true;
    } catch {
      this.publish({ready: false, busy: false, error: 'Waypoint save not confirmed. Restart before retrying.'});
      return false;
    }
  }
}

export const waypointStore = new WaypointStore(Platform.OS === 'android' ? NativeModules.BushMeshPersistence ?? null : null);
