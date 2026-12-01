import type {MapCoordinate} from '../../maps/offlineMapPacks';
import type {ConvoyMapFix} from '../../maps/convoyMapModel';

export const MAX_WAYPOINTS = 50;
export type NavigationWaypoint = MapCoordinate & {id: string; name: string};
export type ImportedRoute = {id: string; name: string; points: MapCoordinate[]};
export type WaypointState = {waypoints: NavigationWaypoint[]; destinationId: string | null; routes?: ImportedRoute[]; selectedRouteId?: string | null};
const safeName = (v: unknown): v is string => typeof v === 'string' && !!v.trim() && v.length <= 80 &&
  !Array.from(v).some(c => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127);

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
  const routeIds = new Set<string>();
  let routePoints = 0;
  if (v.routes !== undefined && (!Array.isArray(v.routes) || v.routes.length > 10)) throw new Error('Invalid imported route list.');
  const routes = v.routes?.map(r => {
    if (!r || typeof r.id !== 'string' || !/^route-[0-9]+$/.test(r.id) || routeIds.has(r.id) ||
        !safeName(r.name) || !Array.isArray(r.points) || r.points.length < 2 || !r.points.every(validNavigationCoordinate)) {
      throw new Error('Invalid imported route.');
    }
    routeIds.add(r.id);
    routePoints += r.points.length;
    if (routePoints > 500) throw new Error('Imported route point limit reached.');
    return {id: r.id, name: r.name.trim(), points: r.points.map(p => ({latitude: p.latitude, longitude: p.longitude}))};
  });
  if (v.selectedRouteId != null && !routeIds.has(v.selectedRouteId)) throw new Error('Invalid selected route.');
  return {waypoints, destinationId: v.destinationId,
    ...(routes !== undefined ? {routes, selectedRouteId: v.selectedRouteId ?? null} : {})};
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
  return decodeWaypoints({...state, waypoints: state.waypoints.filter(p => p.id !== id),
    destinationId: state.destinationId === id ? null : state.destinationId});
}

/** Parse only the normalised, bounded output of the native document importer.
 * Treat all coordinates as user-authored references, never a verified road graph. */
export function mergeGpxImport(state: WaypointState, raw: string): WaypointState {
  if (raw.length > 131072) throw new Error('GPX import capacity exceeded.');
  const v = JSON.parse(raw) as {waypoints: Array<MapCoordinate & {name?: string}>; routes: Array<{name?: string; points: MapCoordinate[]}>};
  if (!v || !Array.isArray(v.waypoints) || !Array.isArray(v.routes) || v.waypoints.length > 50 || v.routes.length > 10 ||
      v.waypoints.length + v.routes.length === 0) throw new Error('No compatible GPX data.');
  let next = decodeWaypoints(state);
  for (const p of v.waypoints) {
    if (!validNavigationCoordinate(p)) throw new Error('Invalid imported coordinate.');
    next = addWaypoint(next, p);
    if (p.name !== undefined) {
      if (!safeName(p.name)) throw new Error('Invalid imported name.');
      next = renameWaypoint(next, next.waypoints[next.waypoints.length - 1].id, p.name);
    }
  }
  const routes = [...(next.routes ?? [])];
  for (const r of v.routes) {
    if (!r || (r.name !== undefined && !safeName(r.name))) throw new Error('Invalid route name.');
    let n = 1;
    while (routes.some(x => x.id === 'route-' + n)) n += 1;
    routes.push({id: 'route-' + n, name: r.name ?? 'Imported route ' + n, points: r.points});
  }
  return decodeWaypoints({...next, routes, selectedRouteId: next.selectedRouteId ?? null});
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
