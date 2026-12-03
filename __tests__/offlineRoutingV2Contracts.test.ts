import {eligibleNavigationFix, type NavigationObservationProjection} from '../src/navigation/navigationEligibility';
import {routeSegmentsCovered} from '../src/navigation/routeSegmentCoverage';
import {calculateRouteProgress, prepareRouteProgressIndex} from '../src/navigation/routeProgress';
import type {BushMeshRoutePlan} from '../src/navigation/offlineRouting';
import type {OfflineMapPack} from '../src/maps/offlineMapPacks';

const point=(longitude:number, latitude=0)=>({latitude,longitude});
const observation:NavigationObservationProjection={
  version:2,source:'android-gps',evidence:'android-native-fix',sourceInstanceId:'phone',sessionGeneration:1,latitude:-37,longitude:146,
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

import {convertValhallaProof, ValhallaOfflineRouteEngine, type ValhallaNativeRoutingPort} from '../src/navigation/valhallaOfflineEngine';
import type {BushMeshRouteRequest} from '../src/navigation/offlineRouting';
const graph='a'.repeat(64);
const request:BushMeshRouteRequest={start:point(146,-37),destination:point(146.01,-37),via:[],profile:'car',avoid:[]};
// Deterministic parser fixture only: never a genuine road-routing proof.
const output={engineVersion:'3.9.2',graphSha256:graph,distanceMeters:900,estimatedDurationSeconds:60,
  geometry:[request.start,request.destination],maneuvers:[
    {type:1,instruction:'Depart',begin_shape_index:0,end_shape_index:1},
    {type:4,instruction:'Arrive',begin_shape_index:1,end_shape_index:1},
  ]};
test('research adapter binds graph and endpoint and retains genuine instruction shape indexes',()=>{
  const plan=convertValhallaProof(request,output,graph,'test',0);
  expect(plan.graphSha256).toBe(graph);
  expect(plan.maneuvers.map(m=>m.type)).toEqual(['depart','arrive']);
  expect(plan.endpoints?.map(p=>p.displacementMeters)).toEqual([0,0]);
  expect(()=>convertValhallaProof(request,{...output,graphSha256:'b'.repeat(64)},graph,'test',0)).toThrow();
  expect(()=>convertValhallaProof({...request,destination:point(147,-37)},output,graph,'test',0)).toThrow();
  expect(()=>convertValhallaProof({...request,via:[{...point(146.005,-37),id:'stop',label:null}]},output,graph,'test',0)).toThrow();
});
test('cancel invalidates delivery but does not make an outstanding native actor idle',async()=>{
  let resolveNative:(value:unknown)=>void=()=>undefined;
  const nativeResult=new Promise<unknown>(resolve=>{resolveNative=resolve;});
  const port:ValhallaNativeRoutingPort={
    readiness:async()=>({state:'ready',engineCommit:'a919bb6b64d61d12f79ea5466d5cf599a39714ad',graphSha256:graph}),
    route:()=>nativeResult,cancelDelivery:async()=> 'delivery-invalidated',
  };
  const engine=new ValhallaOfflineRouteEngine(port);
  const result=engine.route(request);
  const rejection=expect(result).rejects.toMatchObject({code:'CANCELLED'});
  await Promise.resolve();
  await engine.cancelActiveRoute();
  await expect(engine.route(request)).rejects.toMatchObject({code:'BUSY'});
  resolveNative(output);
  await rejection;
});

test('parallel return road and switchback cannot jump ahead of the bounded progress corridor',()=>{
  const plan:BushMeshRoutePlan={id:'switchback',engineId:'fixture',engineVersion:'1',createdAtMs:0,
    profile:'car',geometry:[point(0),point(0.01),point(0.01,0.0001),point(0,0.0001)],
    maneuvers:[],distanceMeters:2240,estimatedDurationSeconds:200,sourceDataVersion:'fixture'};
  const index=prepareRouteProgressIndex(plan);
  const first=calculateRouteProgress(plan,point(0),{index,allowArrival:false});
  // A fix on the nearby later return leg must not jump to the destination.
  const nearReturn=calculateRouteProgress(plan,point(0.001,0.0001),{previous:first,index});
  expect(nearReturn.nearestSegmentIndex).toBe(0);
  expect(nearReturn.distanceAlongRouteMeters).toBeLessThan(300);
  expect(nearReturn.status).not.toBe('arrived');
});
test('final-leg arrival occurs only after traversing the preceding route corridor',()=>{
  const plan:BushMeshRoutePlan={id:'straight',engineId:'fixture',engineVersion:'1',createdAtMs:0,
    profile:'car',geometry:[point(0),point(0.01)],maneuvers:[],distanceMeters:1112,
    estimatedDurationSeconds:120,sourceDataVersion:'fixture'};
  const index=prepareRouteProgressIndex(plan);
  let current=calculateRouteProgress(plan,point(0),{index,allowArrival:false});
  for(let i=1;i<=10;i++)current=calculateRouteProgress(plan,point(i*0.001),{index,previous:current});
  expect(current.status).toBe('arrived');
  expect(current.remainingDistanceMeters).toBe(0);
});
