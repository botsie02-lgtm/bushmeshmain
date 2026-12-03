import {eligibleNavigationFix, type NavigationObservationProjection} from '../src/navigation/navigationEligibility';
import {routeSegmentsCovered} from '../src/navigation/routeSegmentCoverage';
import {calculateRouteProgress} from '../src/navigation/routeProgress';
import type {BushMeshRoutePlan} from '../src/navigation/offlineRouting';
import type {OfflineMapPack} from '../src/maps/offlineMapPacks';

const point=(longitude:number, latitude=0)=>({latitude,longitude});
const observation:NavigationObservationProjection={
  version:2,source:'android-gps',evidence:'android-native-fix',latitude:-37,longitude:146,
  acquiredAtMs:1000,receivedMonotonicMs:100,fixAgeUpperBoundMs:100,
  validity:'valid',freshness:'live',accuracyMeters:10,
};
test('routing fails closed for absent eligibility, stale, cached or node data',()=>{
  expect(eligibleNavigationFix({observation,navigationEligible:true},1100,200)).not.toBeNull();
  expect(eligibleNavigationFix({observation,navigationEligible:false},1100,200)).toBeNull();
  expect(eligibleNavigationFix({observation,navigationEligible:true},7000,6200)).toBeNull();
  expect(eligibleNavigationFix({observation:{...observation,source:'meshcore-node-gps'},navigationEligible:true},1100,200)).toBeNull();
  expect(eligibleNavigationFix({observation:{...observation,freshness:'historical'},navigationEligible:true},1100,200)).toBeNull();
});
const pack=(id:string,west:number,east:number):OfflineMapPack=>({
  id,name:id,version:'1',bounds:{west,east,south:-1,north:1},
  state:'ready',downloadedBytes:1,totalBytes:1,checksumVerified:true,
});
test('covered vertices do not hide a gap between map rectangles',()=>{
  expect(routeSegmentsCovered([point(0),point(2)],[pack('a',-1,0.5),pack('b',1.5,3)])).toBe(false);
  expect(routeSegmentsCovered([point(0),point(2)],[pack('a',-1,1),pack('b',1,3)])).toBe(true);
  expect(routeSegmentsCovered([point(0),point(2)],[{...pack('a',-1,3),simulated:true}])).toBe(false);
});
test('loop near destination does not declare arrival on departure',()=>{
  const plan:BushMeshRoutePlan={id:'loop',engineId:'fixture',engineVersion:'1',createdAtMs:0,
    profile:'car',geometry:[point(0),point(0.01),point(0.01,0.01),point(0,0.01),point(0)],
    maneuvers:[],distanceMeters:4500,estimatedDurationSeconds:400,sourceDataVersion:'fixture'};
  const first=calculateRouteProgress(plan,point(0),{allowArrival:false});
  expect(first.status).toBe('on-route');
  expect(calculateRouteProgress(plan,point(0),{previous:first}).status).not.toBe('arrived');
});
