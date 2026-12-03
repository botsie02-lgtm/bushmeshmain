import type {BushMeshRoutePlan, BushMeshRouteWaypoint} from './offlineRouting';
import type {EligibleNavigationFix} from './navigationEligibility';
import {distanceMeters} from '../convoy/convoy';
import type {BushMeshRouteProgress, RouteProgressIndex} from './routeProgress';

export function sameNavigationSource(a:EligibleNavigationFix,b:EligibleNavigationFix):boolean {
  return a.sourceInstanceId===b.sourceInstanceId&&a.sessionGeneration===b.sessionGeneration;
}
export type DeviationState=Readonly<{count:number;lastFixMs:number;firstFixMs:number}>;
export const emptyDeviation:DeviationState={count:0,lastFixMs:-1,firstFixMs:-1};
/** A timer re-reading the same fix cannot create a deviation episode. */
export function observeDeviation(previous:DeviationState,fix:EligibleNavigationFix,offRoute:boolean):DeviationState {
  if(!offRoute)return emptyDeviation;
  const time=fix.acquiredAtMs;
  if(time<=previous.lastFixMs)return previous;
  if(previous.count===0||time-previous.lastFixMs>5000)return {count:1,firstFixMs:time,lastFixMs:time};
  return {count:Math.min(3,previous.count+1),firstFixMs:previous.firstFixMs,lastFixMs:time};
}
export function deviationQualified(state:DeviationState):boolean {
  return state.count>=3&&state.lastFixMs-state.firstFixMs>=2000;
}
/** Do not drop a stop merely because a nearby return road crosses it.
 * Require the next unvisited leg boundary AND physical proximity. */
export function reachedNextStop(plan:BushMeshRoutePlan,index:RouteProgressIndex,
  progress:BushMeshRouteProgress,fix:EligibleNavigationFix,remaining:readonly BushMeshRouteWaypoint[]):boolean {
  if(progress.status==='off-route'||!remaining.length)return false;
  const leg=plan.legs?.find(l=>l.endWaypointId===remaining[0].id);
  if(!leg)return false;
  const boundary=index.cumulativeMeters[leg.endShapeIndex];
  return Number.isFinite(boundary)&&Math.abs(progress.distanceAlongRouteMeters-boundary)<=40&&
    distanceMeters(fix,plan.geometry[leg.endShapeIndex])<=40;
}
export type NavigationSpeechCue=Readonly<{planId:string;generation:number;cueId:string;text:string}>;
/** Existing speech owner may consume/deduplicate this cue only while the
 * matching plan/generation remains active. No direct TTS or radio interruption. */
export function navigationSpeechCue(plan:BushMeshRoutePlan|null,progress:BushMeshRouteProgress|null,
  active:boolean,generation:number):NavigationSpeechCue|null {
  const maneuver=progress?.nextManeuver;
  if(!active||!plan||progress?.status!=='on-route'||!maneuver||
      progress.distanceToNextManeuverMeters===null||progress.distanceToNextManeuverMeters>100)return null;
  const text=maneuver.verbalInstruction?.trim()||maneuver.instruction.trim();
  return text?{planId:plan.id,generation,cueId:plan.id+':'+maneuver.id,text}:null;
}
