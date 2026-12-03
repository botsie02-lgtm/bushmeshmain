import {deviationQualified,emptyDeviation,observeDeviation,reachedNextStop,sameNavigationSource,navigationSpeechCue} from '../src/navigation/navigationLifecycle';
import {calculateRouteProgress,prepareRouteProgressIndex,remainingEngineDuration} from '../src/navigation/routeProgress';
import type {BushMeshRoutePlan} from '../src/navigation/offlineRouting';
import type {EligibleNavigationFix} from '../src/navigation/navigationEligibility';
const fix=(t:number,longitude=0):EligibleNavigationFix=>({latitude:0,longitude,accuracyMeters:5,
  sourceInstanceId:'phone',sessionGeneration:1,acquiredAtMs:t,receivedMonotonicMs:t});
test('deviation needs distinct fresh observations, not repeated polling',()=>{
  let state=observeDeviation(emptyDeviation,fix(1000),true);
  for(let i=0;i<10;i++)state=observeDeviation(state,fix(1000),true);
  expect(deviationQualified(state)).toBe(false);
  state=observeDeviation(state,fix(2000),true);
  state=observeDeviation(state,fix(3000),true);
  expect(deviationQualified(state)).toBe(true);
  expect(deviationQualified(observeDeviation(state,fix(4000),false))).toBe(false);
  expect(deviationQualified(observeDeviation(state,fix(9000),true))).toBe(false);
  expect(sameNavigationSource(fix(1),{...fix(2),sessionGeneration:2})).toBe(false);
});
const geometry=[{latitude:0,longitude:0},{latitude:0,longitude:.001},{latitude:0,longitude:.002}];
const plan:BushMeshRoutePlan={id:'plan',engineId:'fixture',engineVersion:'1',createdAtMs:1,profile:'car',geometry,
  maneuvers:[{id:'start',type:'depart',instruction:'Drive',coordinate:geometry[0],distanceFromRouteStartMeters:0,
    distanceToNextMeters:111,roadName:null,beginShapeIndex:0,endShapeIndex:1,estimatedDurationSeconds:10},
  {id:'stop',type:'continue',instruction:'Continue',coordinate:geometry[1],distanceFromRouteStartMeters:111,
    distanceToNextMeters:null,roadName:null,beginShapeIndex:1,endShapeIndex:2,estimatedDurationSeconds:20}],
  legs:[{startWaypointId:null,endWaypointId:'stop',startShapeIndex:0,endShapeIndex:1,distanceMeters:111,durationSeconds:10},
  {startWaypointId:'stop',endWaypointId:null,startShapeIndex:1,endShapeIndex:2,distanceMeters:111,durationSeconds:20}],
  distanceMeters:222,estimatedDurationSeconds:30,sourceDataVersion:'fixture'};
test('duration comes from engine timing intervals and unknown timing stays null',()=>{
  const index=prepareRouteProgressIndex(plan);
  expect(remainingEngineDuration(plan,index,0)).toBe(30);
  expect(remainingEngineDuration(plan,index,index.cumulativeMeters[1])).toBe(20);
  expect(remainingEngineDuration({...plan,maneuvers:[]},index,0)).toBeNull();
  expect(calculateRouteProgress(plan,fix(1,.001),{index}).estimatedRemainingDurationSeconds).toBeCloseTo(20,4);
});
test('stop progression needs matching route distance and physical proximity; speech is active scoped',()=>{
  const index=prepareRouteProgressIndex(plan);
  const start=calculateRouteProgress(plan,fix(1),{index,allowArrival:false});
  const remaining=[{...geometry[1],id:'stop',label:null}];
  expect(reachedNextStop(plan,index,start,fix(1,.001),remaining)).toBe(false);
  const at=calculateRouteProgress(plan,fix(2,.001),{index,previous:start,allowArrival:false});
  expect(reachedNextStop(plan,index,at,fix(2,.001),remaining)).toBe(true);
  expect(navigationSpeechCue(plan,start,false,1)).toBeNull();
  expect(navigationSpeechCue(plan,start,true,1)).toMatchObject({planId:'plan',generation:1,text:'Drive'});
});
