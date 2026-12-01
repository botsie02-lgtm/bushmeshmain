import type {MapCoordinate} from '../../maps/offlineMapPacks';
import type {ConvoyMapFix} from '../../maps/convoyMapModel';

export const MAX_WAYPOINTS = 50;
export type NavigationWaypoint = MapCoordinate & {id: string; name: string};
export type WaypointState = {waypoints: NavigationWaypoint[]; destinationId: string | null};

export function validNavigationCoordinate(value: unknown): value is MapCoordinate {
  if (!value || typeof value !== 'object') return false;
  const p = value as Partial<MapCoordinate>;
  return typeof p.latitude === 'number' && Number.isFinite(p.latitude) &&
    Math.abs(p.latitude) <= 85.05112878 && typeof p.longitude === 'number' &&
    Number.isFinite(p.longitude) && Math.abs(p.longitude) <= 180;
}

export function decodeWaypoints(value: unknown): WaypointState {
  if (!value || typeof value !== 'object') throw new Error('Invalid waypoint storage.');
  const v = value as Partial<WaypointState>;
  if (!Array.isArray(v.waypoints) || v.waypoints.length > MAX_WAYPOINTS) throw new Error('Invalid waypoint list.');
  const ids = new Set<string>();
  const waypoints = v.waypoints.map(p => {
    if (!validNavigationCoordinate(p) || typeof p.id !== 'string' ||
      !/^[a-z0-9-]{1,80}$/.test(p.id) || ids.has(p.id) ||
      typeof p.name !== 'string' || !p.name.trim() || p.name.length > 80 ||
      Array.from(p.name).some(char => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127)) throw new Error('Invalid waypoint.');
    ids.add(p.id);
    return {id: p.id, name: p.name.trim(), latitude: p.latitude, longitude: p.longitude};
  });
  if (v.destinationId !== null && (typeof v.destinationId !== 'string' || !ids.has(v.destinationId))) {
    throw new Error('Invalid saved destination.');
  }
  return {waypoints, destinationId: v.destinationId};
}

export function addWaypoint(state: WaypointState, coordinate: MapCoordinate): WaypointState {
  if (!validNavigationCoordinate(coordinate)) throw new Error('Invalid map coordinate.');
  if (state.waypoints.length >= MAX_WAYPOINTS) throw new Error('Waypoint limit reached. Remove one before adding.');
  let n = 1;
  while (state.waypoints.some(p => p.id === 'waypoint-' + n)) n += 1;
  return decodeWaypoints({...state, waypoints: [...state.waypoints,
    {id: 'waypoint-' + n, name: 'Waypoint ' + n, latitude: coordinate.latitude, longitude: coordinate.longitude}]});
}

export function renameWaypoint(state: WaypointState, id: string, name: string): WaypointState {
  return decodeWaypoints({...state, waypoints: state.waypoints.map(p => p.id === id ? {...p, name: name.trim()} : p)});
}

export function removeWaypoint(state: WaypointState, id: string): WaypointState {
  return decodeWaypoints({waypoints: state.waypoints.filter(p => p.id !== id),
    destinationId: state.destinationId === id ? null : state.destinationId});
}

const radians = Math.PI / 180;
export function directTo(from: MapCoordinate, to: MapCoordinate): {distanceMeters: number; bearingDegrees: number | null} {
  if (!validNavigationCoordinate(from) || !validNavigationCoordinate(to)) throw new Error('Invalid guidance coordinate.');
  const a = from.latitude * radians, b = to.latitude * radians;
  const d = (to.longitude - from.longitude) * radians;
  const h = Math.sin((b - a) / 2) ** 2 + Math.cos(a) * Math.cos(b) * Math.sin(d / 2) ** 2;
  const distanceMeters = 6371008.8 * 2 * Math.asin(Math.sqrt(Math.max(0, Math.min(1, h))));
  const y = Math.sin(d) * Math.cos(b);
  const x = Math.cos(a) * Math.sin(b) - Math.sin(a) * Math.cos(b) * Math.cos(d);
  return {distanceMeters, bearingDegrees: distanceMeters < 1 || Math.hypot(x, y) < 1e-12 ? null :
    (Math.atan2(y, x) / radians + 360) % 360};
}

export function freshGuidanceFix(fix: ConvoyMapFix | null, nowMs: number): fix is ConvoyMapFix {
  return !!fix && validNavigationCoordinate(fix) && Number.isFinite(nowMs) &&
    Number.isFinite(fix.receivedAtMs) && fix.receivedAtMs <= nowMs &&
    nowMs - fix.receivedAtMs <= 15000 && typeof fix.accuracyMeters === 'number' &&
    Number.isFinite(fix.accuracyMeters) && fix.accuracyMeters >= 0 && fix.accuracyMeters <= 100;
}
