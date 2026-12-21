import type {BushMeshRouteLeg, BushMeshRoutePlan, BushMeshRouteWaypoint} from '../../navigation/offlineRouting';

export const MAX_PLANNED_STOPS = 19; // 18 intermediate + destination; Valhalla 20 locations including start.
export const MAX_SAVED_PLANNED_TRIPS = 8;
export type PlannedStop = BushMeshRouteWaypoint;
export type PlannedTrip = {id: string; name: string; savedAtMs: number; stops: PlannedStop[]};
export type PlannedRouteArchive = {version: 1; trips: PlannedTrip[]};
export const emptyPlannedArchive = (): PlannedRouteArchive => ({version: 1, trips: []});

const validText = (value: unknown, max: number): value is string =>
  typeof value === 'string' && !!value.trim() && value.length <= max &&
  !/[\u0000-\u001f\u007f]/.test(value);
export function validPlannedStop(value: unknown): value is PlannedStop {
  if (!value || typeof value !== 'object') return false;
  const s = value as Record<string, unknown>;
  return validText(s.id, 128) && (s.label === null || validText(s.label, 240)) &&
    typeof s.latitude === 'number' && Number.isFinite(s.latitude) && Math.abs(s.latitude) <= 90 &&
    typeof s.longitude === 'number' && Number.isFinite(s.longitude) && Math.abs(s.longitude) <= 180;
}
export function validateStops(stops: readonly PlannedStop[]): PlannedStop[] {
  if (!Array.isArray(stops) || stops.length > MAX_PLANNED_STOPS ||
      stops.some(stop => !validPlannedStop(stop)) ||
      new Set(stops.map(stop => stop.id)).size !== stops.length) {
    throw new Error('Invalid planned route stops or native Valhalla stop limit exceeded.');
  }
  return stops.map(stop => ({id: stop.id, label: stop.label,
    latitude: stop.latitude, longitude: stop.longitude}));
}
export function appendStop(stops: readonly PlannedStop[], stop: PlannedStop): PlannedStop[] {
  return validateStops([...stops, stop]);
}
export function moveStop(stops: readonly PlannedStop[], index: number, direction: -1 | 1): PlannedStop[] {
  if (!Number.isInteger(index) || index < 0 || index >= stops.length || ![-1,1].includes(direction)) throw new Error('Invalid stop move.');
  const nextIndex = index + direction;
  if (nextIndex < 0 || nextIndex >= stops.length) return validateStops(stops);
  const result = validateStops(stops);
  [result[index], result[nextIndex]] = [result[nextIndex], result[index]];
  return result;
}
export function removeStop(stops: readonly PlannedStop[], id: string): PlannedStop[] {
  if (!stops.some(s => s.id === id)) throw new Error('Unknown stop.');
  return validateStops(stops.filter(s => s.id !== id));
}
export function decodePlannedRoutes(raw: string): PlannedRouteArchive {
  if (typeof raw !== 'string' || raw.length > 65536) throw new Error('Planned routes exceed archive limit.');
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid planned routes.');
  const o = parsed as Record<string, unknown>;
  if (o.version !== 1 || !Array.isArray(o.trips) || o.trips.length > MAX_SAVED_PLANNED_TRIPS) throw new Error('Unsupported planned trips archive.');
  const ids = new Set<string>();
  const trips: PlannedTrip[] = o.trips.map((value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid saved trip.');
    const t = value as Record<string, unknown>;
    if (!validText(t.id, 128) || !/^planned-[A-Za-z0-9-]+$/.test(t.id) || ids.has(t.id) ||
        !validText(t.name, 80) || typeof t.savedAtMs !== 'number' ||
        !Number.isSafeInteger(t.savedAtMs) || t.savedAtMs < 0 ||
        !Array.isArray(t.stops) || t.stops.length === 0) throw new Error('Invalid saved trip.');
    ids.add(t.id);
    return {id: t.id, name: t.name.trim(), savedAtMs: t.savedAtMs, stops: validateStops(t.stops)};
  });
  return {version: 1, trips};
}
export function stopsForRouting(stops: readonly PlannedStop[]): {destination: PlannedStop; via: PlannedStop[]} {
  const validated = validateStops(stops);
  if (!validated.length) throw new Error('Select a destination.');
  return {destination: validated[validated.length - 1], via: validated.slice(0, -1)};
}
export type PlannedLeg = {index: number; from: string; to: string; distanceMeters: number; durationSeconds: number};
export function legsForPlannedTrip(plan: BushMeshRoutePlan, stops: readonly PlannedStop[]): PlannedLeg[] | null {
  const validated = validateStops(stops);
  if (!validated.length || !plan.legs || plan.legs.length !== validated.length) return null;
  if (plan.legs.some((leg: BushMeshRouteLeg, i) =>
    leg.endWaypointId !== (i === validated.length - 1 ? null : validated[i].id) ||
    (i > 0 && leg.startWaypointId !== validated[i - 1].id) ||
    (i === 0 && leg.startWaypointId !== null) ||
    !Number.isInteger(leg.startShapeIndex) || !Number.isInteger(leg.endShapeIndex) ||
    leg.startShapeIndex < 0 || leg.endShapeIndex <= leg.startShapeIndex ||
    leg.endShapeIndex >= plan.geometry.length ||
    (i > 0 && leg.startShapeIndex !== plan.legs![i-1].endShapeIndex) ||
    (i === 0 && leg.startShapeIndex !== 0) ||
    !Number.isFinite(leg.distanceMeters) || leg.distanceMeters <= 0 ||
    !Number.isFinite(leg.durationSeconds) || leg.durationSeconds <= 0)) return null;
  if (Math.abs(plan.legs.reduce((sum,leg)=>sum+leg.distanceMeters,0)-plan.distanceMeters)>2*validated.length ||
      plan.estimatedDurationSeconds === null ||
      Math.abs(plan.legs.reduce((sum,leg)=>sum+leg.durationSeconds,0)-plan.estimatedDurationSeconds)>.01*validated.length) return null;
  return plan.legs.map((leg,i)=>({index:i+1,from:i===0?'Current GPS':validated[i-1].label || 'Stop '+i,
    to:validated[i].label || 'Stop '+(i+1),distanceMeters:leg.distanceMeters,durationSeconds:leg.durationSeconds}));
}
export function itineraryMatches(stops: readonly PlannedStop[], itinerary: {
  destination: {latitude: number; longitude: number}; via: readonly BushMeshRouteWaypoint[];
} | null): boolean {
  if (!itinerary || stops.length === 0) return false;
  const {destination,via}=stopsForRouting(stops);
  return destination.latitude===itinerary.destination.latitude && destination.longitude===itinerary.destination.longitude &&
    via.length===itinerary.via.length && via.every((s,i)=>s.id===itinerary.via[i].id &&
      s.latitude===itinerary.via[i].latitude && s.longitude===itinerary.via[i].longitude);
}
