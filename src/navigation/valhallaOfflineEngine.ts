import {distanceMeters, type Coordinate} from '../convoy/convoy';
import {
  type BushMeshOfflineRouteEngine,
  type BushMeshRouteRequest,
  type BushMeshRoutePlan,
  type BushMeshRouteManeuver,
  type BushMeshRouteLeg,
  type BushMeshManeuverType,
  validateRouteRequest,
  validateRoutePlan,
} from './offlineRouting';

export type RoutingFailureCode =
  | 'ENGINE_UNAVAILABLE' | 'GRAPH_MISSING' | 'GRAPH_CORRUPT'
  | 'GRAPH_INCOMPATIBLE' | 'OUTSIDE_COVERAGE' | 'NO_ROUTE'
  | 'UNSUPPORTED_PROFILE' | 'UNSUPPORTED_AVOIDANCE' | 'UNSUPPORTED_VIA'
  | 'ENDPOINT_DISPLACEMENT' | 'CANCELLED' | 'BUSY' | 'INVALID_RESPONSE'
  | 'RESOURCE_LIMIT' | 'INTERNAL_ERROR';

export class OfflineRoutingError extends Error {
  constructor(readonly code: RoutingFailureCode, message: string) {
    super(message);
    this.name = 'OfflineRoutingError';
  }
}
export type NativeRoutingReadiness = Readonly<{
  state: 'ready' | 'engine-unavailable' | 'graph-missing' | 'graph-corrupt' | 'graph-incompatible';
  engineCommit: string;
  graphSha256: string | null;
}>;

/** Proposed bridge, deliberately not registered in the production app.
 * The isolated native research APK has no React Native runtime.
 * cancelDelivery must not claim native execution was interrupted.
 */
export interface ValhallaNativeRoutingPort {
  readiness(): Promise<NativeRoutingReadiness>;
  route(request: BushMeshRouteRequest): Promise<unknown>;
  cancelDelivery(): Promise<'delivery-invalidated'>;
  /** Owner stops submission, invalidates delivery, awaits outstanding settlement, then releases. */
  releaseGraph?(): Promise<void>;
}
const revision='a919bb6b64d61d12f79ea5466d5cf599a39714ad';
const shaPattern=/^[0-9a-f]{64}$/;
const fail=(message:string):never=>{throw new OfflineRoutingError('INVALID_RESPONSE',message);};
function object(v:unknown):Record<string,unknown> {
  if (!v || typeof v!=='object' || Array.isArray(v)) return fail('Invalid native routing object.');
  return v as Record<string,unknown>;
}
function number(v:unknown):number {
  if (typeof v!=='number' || !Number.isFinite(v) || v<0) return fail('Invalid native routing numeric field.');
  return v;
}
function coordinate(v:unknown):Coordinate {
  const p=object(v);
  if (typeof p.latitude!=='number'||typeof p.longitude!=='number'||
      !Number.isFinite(p.latitude)||!Number.isFinite(p.longitude)||
      Math.abs(p.latitude)>90||Math.abs(p.longitude)>180) return fail('Invalid native coordinate.');
  return {latitude:p.latitude,longitude:p.longitude};
}
function typeFor(v:unknown):BushMeshManeuverType {
  if(typeof v!=='number'||!Number.isInteger(v)) return fail('Invalid manoeuvre type.');
  if([1,2,3].includes(v))return 'depart';
  if([4,5,6].includes(v))return 'arrive';
  if([7,8,17,22].includes(v))return 'continue';
  if([9,10,11].includes(v))return 'turn-right';
  if([14,15,16].includes(v))return 'turn-left';
  if([12,13].includes(v))return 'u-turn';
  if([18,20,23,37].includes(v))return 'keep-right';
  if([19,21,24,38].includes(v))return 'keep-left';
  if([26,27].includes(v))return 'roundabout';
  return 'other';
}

/** Converts the actual isolated backend JSON shape into the existing contract.
 * Preserve native leg boundaries and independently validate every requested stop.
 */
export function convertValhallaProof(
  request:BushMeshRouteRequest, output:unknown, expectedGraph:string, planId:string,
  createdAtMs:number,
):BushMeshRoutePlan {
  validateRouteRequest(request);
  if(request.via.length>18) throw new OfflineRoutingError('UNSUPPORTED_VIA','Native limit is 20 locations.');
  if(request.profile!=='car') throw new OfflineRoutingError('UNSUPPORTED_PROFILE','Only car research routing is supported.');
  if(request.avoid.length) throw new OfflineRoutingError('UNSUPPORTED_AVOIDANCE','No avoidance guarantee qualified.');
  const result=object(output);
  if(result.researchComparison===true) throw new OfflineRoutingError('ENDPOINT_DISPLACEMENT','Research-only route cannot activate navigation.');
  if(result.engineVersion!=='3.9.2'||result.graphSha256!==expectedGraph||!shaPattern.test(expectedGraph))
    return fail('Unexpected engine or graph identity.');
  if(!Array.isArray(result.geometry)||result.geometry.length<2||result.geometry.length>200000)
    return fail('Invalid native geometry length.');
  const geometry=result.geometry.map(coordinate);
  const cumulative=[0];
  for(let i=1;i<geometry.length;i++) cumulative.push(cumulative[i-1]+distanceMeters(geometry[i-1],geometry[i]));
  const distance=number(result.distanceMeters),duration=number(result.estimatedDurationSeconds);
  if(distance<=0||duration<=0||cumulative[cumulative.length-1]<=0) return fail('Empty road route.');
  const requested=[request.start,...request.via,request.destination];
  const waypointIds=[null,...request.via.map(w=>w.id),null];
  const rawLegs=result.legs===undefined&&request.via.length===0
    ?[{startShapeIndex:0,endShapeIndex:geometry.length-1,distanceMeters:distance,durationSeconds:duration}]
    :result.legs;
  if(!Array.isArray(rawLegs)||rawLegs.length!==requested.length-1)
    return fail('Native route does not preserve every requested leg.');
  let lastShape=0;
  const legs:BushMeshRouteLeg[]=rawLegs.map((value,i)=>{
    const leg=object(value);
    const start=number(leg.startShapeIndex),end=number(leg.endShapeIndex);
    if(!Number.isInteger(start)||!Number.isInteger(end)||start!==lastShape||end<=start||end>=geometry.length)
      return fail('Invalid native leg shape continuity.');
    lastShape=end;
    const metres=number(leg.distanceMeters),seconds=number(leg.durationSeconds);
    if(metres<=0||seconds<=0)return fail('Empty native leg.');
    return {startWaypointId:waypointIds[i],endWaypointId:waypointIds[i+1],
      startShapeIndex:start,endShapeIndex:end,distanceMeters:metres,durationSeconds:seconds};
  });
  if(lastShape!==geometry.length-1||
    Math.abs(legs.reduce((sum,leg)=>sum+leg.distanceMeters,0)-distance)>2*legs.length||
    Math.abs(legs.reduce((sum,leg)=>sum+leg.durationSeconds,0)-duration)>0.01*legs.length)
    return fail('Native leg totals or final shape do not match trip.');
  const endpoints=requested.map((point,i)=>{
    const snapped=geometry[i===0?0:legs[i-1].endShapeIndex];
    const displacementMeters=distanceMeters(point,snapped);
    if(displacementMeters>100)
      throw new OfflineRoutingError('ENDPOINT_DISPLACEMENT','Native endpoint exceeds 100 metres.');
    return {requested:{latitude:point.latitude,longitude:point.longitude},snapped,displacementMeters};
  });
  if(!Array.isArray(result.maneuvers)||result.maneuvers.length<2||result.maneuvers.length>geometry.length*2)
    return fail('Invalid manoeuvre count.');
  let prior=-1;
  let priorLeg=-1;
  const maneuverLegs:number[]=[];
  const maneuvers:BushMeshRouteManeuver[]=result.maneuvers.map((value,i)=>{
    const m=object(value);
    const begin=number(m.begin_shape_index),end=number(m.end_shape_index);
    if(!Number.isInteger(begin)||!Number.isInteger(end)||begin<prior||end<begin||end>=geometry.length)
      return fail('Invalid manoeuvre shape indexes.');
    const legIndex=m.legIndex===undefined&&legs.length===1?0:number(m.legIndex);
    if(!Number.isInteger(legIndex)||legIndex<priorLeg||legIndex>=legs.length||
      begin<legs[legIndex].startShapeIndex||end>legs[legIndex].endShapeIndex)
      return fail('Manoeuvre does not belong to declared leg.');
    maneuverLegs.push(legIndex);
    priorLeg=legIndex;
    prior=begin;
    if(typeof m.instruction!=='string'||!m.instruction.trim()||m.instruction.length>500)
      return fail('Invalid manoeuvre instruction.');
    return {id:planId+':'+i,type:typeFor(m.type),instruction:m.instruction,
      coordinate:geometry[begin],distanceFromRouteStartMeters:cumulative[begin],
      distanceToNextMeters:null,
      roadName:Array.isArray(m.street_names)&&typeof m.street_names[0]==='string'?m.street_names[0]:null,
      beginShapeIndex:begin,endShapeIndex:end,
      verbalInstruction:typeof m.verbal_pre_transition_instruction==='string'?m.verbal_pre_transition_instruction:null,
      estimatedDurationSeconds:typeof m.time==='number'&&Number.isFinite(m.time)&&m.time>=0?m.time:null,
      roundaboutExit:typeof m.roundabout_exit_count==='number'&&Number.isInteger(m.roundabout_exit_count)&&m.roundabout_exit_count>0?m.roundabout_exit_count:null};
  });
  for(let i=0;i<legs.length;i++){
    const sequence=maneuvers.filter((_,index)=>maneuverLegs[index]===i);
    if(sequence.length<2||sequence[0].type!=='depart'||sequence[sequence.length-1].type!=='arrive'||
      sequence[0].beginShapeIndex!==legs[i].startShapeIndex||
      sequence[sequence.length-1].endShapeIndex!==legs[i].endShapeIndex)
      return fail('Missing leg departure or arrival instruction.');
  }
  for(let i=0;i+1<maneuvers.length;i++) maneuvers[i].distanceToNextMeters=
    maneuvers[i+1].distanceFromRouteStartMeters-maneuvers[i].distanceFromRouteStartMeters;
  const plan:BushMeshRoutePlan={id:planId,engineId:'valhalla-mobile',engineVersion:'0.6.6/3.9.2',
    createdAtMs,profile:'car',geometry,maneuvers,distanceMeters:distance,
    estimatedDurationSeconds:duration,sourceDataVersion:expectedGraph,graphSha256:expectedGraph,
    legs,endpoints};
  validateRoutePlan(plan);
  return plan;
}

export class ValhallaOfflineRouteEngine implements BushMeshOfflineRouteEngine {
  readonly id='valhalla-mobile';
  readonly version='0.6.6/3.9.2';
  readonly capabilities:BushMeshOfflineRouteEngine['capabilities']={
    profiles:['car'],supportedAvoidances:[],worksOffline:true,avoidanceGuarantees:{},
  };
  private generation=0;
  private busy=false;
  constructor(private readonly port:ValhallaNativeRoutingPort) {}
  async isReady():Promise<boolean>{
    const status=await this.port.readiness();
    return status.state==='ready'&&status.engineCommit===revision&&
      typeof status.graphSha256==='string'&&shaPattern.test(status.graphSha256);
  }
  async route(request:BushMeshRouteRequest):Promise<BushMeshRoutePlan>{
    validateRouteRequest(request);
    if(request.profile!=='car')throw new OfflineRoutingError('UNSUPPORTED_PROFILE','Only car research routing is supported.');
    if(request.via.length>18)throw new OfflineRoutingError('UNSUPPORTED_VIA','Native limit is 20 locations.');
    if(request.avoid.length)throw new OfflineRoutingError('UNSUPPORTED_AVOIDANCE','No avoidance guarantee qualified.');
    if(this.busy)throw new OfflineRoutingError('BUSY','Native calculation still outstanding.');
    this.busy=true;
    const token=++this.generation;
    try{
      const status=await this.port.readiness();
      const hash=status.graphSha256;
      if(status.state!=='ready'||status.engineCommit!==revision||!hash||!shaPattern.test(hash))
        throw new OfflineRoutingError('ENGINE_UNAVAILABLE','No verified compatible graph.');
      if(token!==this.generation)throw new OfflineRoutingError('CANCELLED','Delivery invalidated.');
      const output=await this.port.route(request);
      if(token!==this.generation)throw new OfflineRoutingError('CANCELLED','Delivery invalidated.');
      const now=Date.now();
      return convertValhallaProof(request,output,hash,'valhalla-'+now+'-'+token,now);
    }finally{this.busy=false;}
  }
  async cancelActiveRoute():Promise<void>{
    this.generation++;
    await this.port.cancelDelivery();
    // busy remains true until the original native request actually settles.
  }
}
