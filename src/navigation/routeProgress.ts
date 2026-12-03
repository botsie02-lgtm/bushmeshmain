import {Coordinate, distanceMeters} from '../convoy/convoy';
import {BushMeshRouteManeuver, BushMeshRoutePlan} from './offlineRouting';

export type BushMeshRouteProgressStatus =
  | 'on-route'
  | 'off-route'
  | 'arrived';

export type BushMeshRouteProgress = {
  status: BushMeshRouteProgressStatus;
  nearestSegmentIndex: number;
  segmentFraction: number;
  crossTrackDistanceMeters: number;
  distanceAlongRouteMeters: number;
  remainingDistanceMeters: number;
  distanceToDestinationMeters: number;
  offRouteThresholdMeters: number;
  nextManeuver: BushMeshRouteManeuver | null;
  distanceToNextManeuverMeters: number | null;
  /** Static engine travel-time model, not a wall-clock arrival prediction. */
  estimatedRemainingDurationSeconds: number | null;
};

export type RouteProgressOptions = {
  horizontalAccuracyMeters?: number | null;
  minimumOffRouteMeters?: number;
  arrivalRadiusMeters?: number;
  previous?: BushMeshRouteProgress | null;
  allowArrival?: boolean;
  index?: RouteProgressIndex;
};

export type RouteProgressIndex = Readonly<{
  geometry: BushMeshRoutePlan['geometry'];
  cumulativeMeters: readonly number[];
}>;

/** Build once for an immutable route plan; progress updates search a bounded
 * along-route corridor rather than scanning the entire geometry each fix. */
export function prepareRouteProgressIndex(plan: BushMeshRoutePlan): RouteProgressIndex {
  const cumulativeMeters = [0];
  if (plan.geometry.length < 2) throw new Error('Route geometry requires at least two points.');
  for (let i=1;i<plan.geometry.length;i++) {
    const segment=distanceMeters(plan.geometry[i-1],plan.geometry[i]);
    if (!Number.isFinite(segment) || segment<0) throw new Error('Invalid segment distance.');
    cumulativeMeters.push(cumulativeMeters[i-1]+segment);
  }
  if (cumulativeMeters[cumulativeMeters.length-1]<=0) throw new Error('Route geometry has no length.');
  return {geometry:plan.geometry,cumulativeMeters};
}

function segmentAt(cumulative:readonly number[], along:number):number {
  let lo=0,hi=cumulative.length-1;
  while(lo+1<hi) {
    const mid=Math.floor((lo+hi)/2);
    if(cumulative[mid]<=along)lo=mid;
    else hi=mid;
  }
  return Math.min(lo,cumulative.length-2);
}

const EARTH_RADIUS_METERS = 6_371_000;

function toRadians(value: number): number {
  return (value * Math.PI) / 180;
}

function normalizedLongitudeDeltaDegrees(delta: number): number {
  return ((delta + 540) % 360) - 180;
}

function localVectorMeters(origin: Coordinate, point: Coordinate): [number, number] {
  const refLatitude = toRadians((origin.latitude + point.latitude) / 2);
  const deltaLongitude = toRadians(
    normalizedLongitudeDeltaDegrees(point.longitude - origin.longitude),
  );
  const deltaLatitude = toRadians(point.latitude - origin.latitude);
  return [
    EARTH_RADIUS_METERS * deltaLongitude * Math.cos(refLatitude),
    EARTH_RADIUS_METERS * deltaLatitude,
  ];
}

function closestPointOnSegment(
  position: Coordinate,
  start: Coordinate,
  end: Coordinate,
  minFraction = 0,
  maxFraction = 1,
): {fraction: number; distanceMeters: number} {
  const [px, py] = localVectorMeters(start, position);
  const [bx, by] = localVectorMeters(start, end);
  const segmentLengthSquared = bx * bx + by * by;

  if (segmentLengthSquared <= 0.0001) {
    return {fraction: minFraction, distanceMeters: Math.hypot(px, py)};
  }

  const rawFraction = (px * bx + py * by) / segmentLengthSquared;
  const fraction = Math.max(minFraction, Math.min(maxFraction, rawFraction));
  const closestX = bx * fraction;
  const closestY = by * fraction;
  return {
    fraction,
    distanceMeters: Math.hypot(px - closestX, py - closestY),
  };
}

function nextManeuverForProgress(
  maneuvers: BushMeshRouteManeuver[],
  distanceAlongRouteMeters: number,
): BushMeshRouteManeuver | null {
  return (
    maneuvers.find(
      maneuver =>
        maneuver.distanceFromRouteStartMeters + 1 >= distanceAlongRouteMeters,
    ) ?? null
  );
}

export function calculateRouteProgress(
  plan: BushMeshRoutePlan,
  position: Coordinate,
  options: RouteProgressOptions = {},
): BushMeshRouteProgress {
  if (plan.geometry.length < 2) {
    throw new Error('Bushmesh route progress requires at least two geometry points.');
  }

  const minimumOffRouteMeters = options.minimumOffRouteMeters ?? 40;
  const arrivalRadiusMeters = options.arrivalRadiusMeters ?? 40;
  if (
    !Number.isFinite(minimumOffRouteMeters) ||
    minimumOffRouteMeters <= 0 ||
    !Number.isFinite(arrivalRadiusMeters) ||
    arrivalRadiusMeters <= 0
  ) {
    throw new Error('Bushmesh route progress thresholds must be positive.');
  }

  const accuracy =
    options.horizontalAccuracyMeters != null &&
    Number.isFinite(options.horizontalAccuracyMeters) &&
    options.horizontalAccuracyMeters >= 0
      ? options.horizontalAccuracyMeters
      : 0;
  const offRouteThresholdMeters = Math.max(
    minimumOffRouteMeters,
    Math.min(accuracy, 50) * 2.5,
  );

  const routeIndex = options.index ?? prepareRouteProgressIndex(plan);
  if (routeIndex.geometry !== plan.geometry) throw new Error('Route progress index mismatch.');
  const cumulative = routeIndex.cumulativeMeters;
  const cumulativeDistance = cumulative[cumulative.length-1];
  const previous = options.previous;
  const previousAlong = previous?.distanceAlongRouteMeters;
  if (previousAlong !== undefined &&
      (!Number.isFinite(previousAlong) || previousAlong<0 || previousAlong>cumulativeDistance)) {
    throw new Error('Invalid prior route progress.');
  }
  const low = previousAlong === undefined ? 0 : Math.max(0, previousAlong-100);
  const high = previousAlong === undefined ? cumulativeDistance : Math.min(cumulativeDistance, previousAlong+300);
  const first = segmentAt(cumulative,low);
  const last = segmentAt(cumulative,high);
  let bestSegmentIndex = first;
  let bestFraction = 0;
  let bestDistance = Number.POSITIVE_INFINITY;
  let bestDistanceAlong = low;
  for (let index=first;index<=last;index++) {
    const start=plan.geometry[index],end=plan.geometry[index+1];
    const base=cumulative[index], length=cumulative[index+1]-base;
    const minFraction=length===0?0:Math.max(0,(low-base)/length);
    const maxFraction=length===0?1:Math.min(1,(high-base)/length);
    if (minFraction>maxFraction) continue;
    const closest=closestPointOnSegment(position,start,end,minFraction,maxFraction);
    const along=base+length*closest.fraction;
    // Earlier along-route distance wins geometric ties, avoiding loop jumps.
    if (closest.distanceMeters<bestDistance) {
      bestDistance=closest.distanceMeters;
      bestSegmentIndex=index;
      bestFraction=closest.fraction;
      bestDistanceAlong=along;
    }
  }
  if (!Number.isFinite(bestDistance)) throw new Error('Route progress projection unavailable.');

  const destination = plan.geometry[plan.geometry.length - 1];
  const distanceToDestinationMeters = distanceMeters(position, destination);
  // A nearby destination is insufficient: the final portion must be reached.
  // Preview/initial activation may explicitly suppress arrival.
  const remainingGeometryMeters = Math.max(0, cumulativeDistance - bestDistanceAlong);
  const arrived = options.allowArrival !== false &&
    bestDistance <= offRouteThresholdMeters &&
    distanceToDestinationMeters <= arrivalRadiusMeters &&
    remainingGeometryMeters <= arrivalRadiusMeters;
  const status: BushMeshRouteProgressStatus = arrived
    ? 'arrived'
    : bestDistance > offRouteThresholdMeters
      ? 'off-route'
      : 'on-route';

  const remainingDistanceMeters = arrived
    ? 0
    : Math.max(0, plan.distanceMeters * remainingGeometryMeters / cumulativeDistance);
  const nextManeuver = arrived
    ? null
    : nextManeuverForProgress(plan.maneuvers, bestDistanceAlong);

  return {
    status,
    estimatedRemainingDurationSeconds: status==='arrived' ? 0 :
      status==='on-route' ? remainingEngineDuration(plan,routeIndex,bestDistanceAlong) : null,
    nearestSegmentIndex: bestSegmentIndex,
    segmentFraction: bestFraction,
    crossTrackDistanceMeters: bestDistance,
    distanceAlongRouteMeters: bestDistanceAlong,
    remainingDistanceMeters,
    distanceToDestinationMeters,
    offRouteThresholdMeters,
    nextManeuver,
    distanceToNextManeuverMeters:
      nextManeuver === null
        ? null
        : Math.max(
            0,
            nextManeuver.distanceFromRouteStartMeters - bestDistanceAlong,
          ),
  };
}

/** Interpolate only within actual engine-timed manoeuvre shape intervals.
 * Unknown/inconsistent timings yield null rather than an invented speed or ETA. */
export function remainingEngineDuration(
  plan:BushMeshRoutePlan,index:RouteProgressIndex,along:number,
):number|null {
  if(index.geometry!==plan.geometry || !Number.isFinite(along) || along<0 ||
      plan.estimatedDurationSeconds===null || !Number.isFinite(plan.estimatedDurationSeconds) ||
      !plan.maneuvers.length)return null;
  let sum=0,remaining=0,covered=0;
  for(const m of plan.maneuvers) {
    const a=m.beginShapeIndex,b=m.endShapeIndex,t=m.estimatedDurationSeconds;
    if(a===undefined||b===undefined||t===null||t===undefined||!Number.isFinite(t)||t<0||
        !Number.isInteger(a)||!Number.isInteger(b)||a!==covered||b<a||b>=index.cumulativeMeters.length)return null;
    const start=index.cumulativeMeters[a],end=index.cumulativeMeters[b];
    if(end===start&&t>0)return null;
    sum+=t;
    if(along<=start)remaining+=t;
    else if(along<end)remaining+=t*(end-along)/(end-start);
    covered=b;
  }
  if(covered!==index.cumulativeMeters.length-1||
      Math.abs(sum-plan.estimatedDurationSeconds)>Math.max(1,plan.maneuvers.length*.1))return null;
  return remaining;
}
