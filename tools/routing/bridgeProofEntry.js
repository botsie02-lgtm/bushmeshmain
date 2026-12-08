import React, {useEffect,useState} from 'react';
import {AppRegistry,Text,View,NativeModules} from 'react-native';
import {createNativeRoutingPort} from '../../src/native/NativeOfflineRouting';
import {ValhallaOfflineRouteEngine} from '../../src/navigation/valhallaOfflineEngine';
import {prepareRouteProgressIndex,remainingEngineDuration} from '../../src/navigation/routeProgress';

const origin={latitude:-37.053,longitude:146.088};
const destination={latitude:-37.1031962,longitude:146.2501845};
const request={start:origin,destination,via:[],profile:'car',avoid:[]};
const graph='4217699195475d835fe8f57551483de4fad691a85f6b7778547082f0695d7f9e';
const assert=(x,msg)=>{if(!x)throw new Error(msg);};
async function rejection(promise,code){
  try{await promise;}catch(e){assert(e.code===code,'expected '+code+', got '+e.code+': '+e.message);return;}
  throw new Error('expected rejection '+code);
}
async function run(){
  const native=NativeModules.BushMeshOfflineRouting;
  const control=NativeModules.BushMeshRoutingBridgeProofControl;
  const originalPort=createNativeRoutingPort();
  assert(originalPort&&native&&control,'missing bridge or fixture control');
  const snapshot=async()=>JSON.parse(await control.snapshot());
  const baseline=await snapshot();
  assert(!baseline.active,'unexpected existing lease');
  const measurements=[];
  // Observe actual native responses through the same production adapter.
  const port={...originalPort,route:async q=>{
    const raw=await originalPort.route(q);
    measurements.push({elapsedMs:raw.elapsedMs,nativeMs:raw.nativeMs,pssBeforeKb:raw.pssBeforeKb,pssKb:raw.pssKb});
    return raw;
  }};
  const engine=new ValhallaOfflineRouteEngine(port);
  const coldStart=global.performance.now();
  assert(await engine.isReady(),'not ready');
  const coldReadyMs=global.performance.now()-coldStart;
  const first=JSON.parse(await native.readiness());
  const lease1=await snapshot();
  assert(lease1.active&&lease1.acquired===baseline.acquired+1,'initial lease');
  const via={...request,via:[{id:'stop',label:null,latitude:-37.0795571,longitude:146.167744}]};
  const plan=await engine.route(via);
  assert(plan.legs.length===2 && plan.endpoints.length===3 && plan.geometry.length>5,'multi-leg route');
  assert(plan.graphSha256===graph,'graph identity');
  assert(plan.endpoints.every(p=>p.displacementMeters<=100),'endpoint displacement');
  const duration=remainingEngineDuration(plan,prepareRouteProgressIndex(plan),0);
  assert(duration===null||(Number.isFinite(duration)&&duration>=0),'invalid remaining duration');
  await rejection(engine.route({...request,destination:{latitude:-37.105,longitude:146.251}}),'ENDPOINT_DISPLACEMENT');
  await rejection(native.route(JSON.stringify({...request,researchComparison:true})),'INVALID_REQUEST');
  await rejection(engine.route({...request,start:{latitude:-34,longitude:150}}),'OUTSIDE_COVERAGE');

  // A cold, native-admitted request is held inside actual lease acquisition.
  // No sleeps determine admission/cancellation ordering; the source reports entry.
  await port.releaseGraph();
  const released1=await snapshot();
  assert(!released1.active&&released1.released===lease1.released+1,'initial lease release');
  await control.armHold();
  let settled=false;
  const outstanding=native.route(JSON.stringify(request)).then(
    ()=>{settled=true;return 'RESOLVED';},error=>{settled=true;return error.code;});
  try{
    let entered=false;
    for(let i=0;i<100;i++){
      if((await snapshot()).entered){entered=true;break;}
      await new Promise(resolve=>setTimeout(resolve,20));
    }
    assert(entered,'native acquisition did not enter');
    const held=await snapshot();
    assert(held.active&&held.leaseId!==lease1.leaseId,'new lease identity');
    await rejection(native.route(JSON.stringify(request)),'BUSY');
    await rejection(native.releaseGraph(),'BUSY');
    assert(await native.cancelDelivery()==='delivery-invalidated','cancellation acknowledgement');
    assert(!settled,'native request settled before worker finished');
    await rejection(native.readiness(),'BUSY');
    assert((await snapshot()).released===released1.released,'lease prematurely released');
  }finally{await control.unblock();}
  assert(await outstanding==='CANCELLED','admitted native request must reject after settlement');
  const afterCancel=JSON.parse(await native.readiness());
  assert(afterCancel.graphEpoch>first.graphEpoch,'new actor epoch');
  const afterCancelPlan=await engine.route(request);
  assert(afterCancelPlan.geometry.length>5,'actor not reusable after cancellation');

  // JS generation invalidation also suppresses an outstanding readiness result.
  const obsolete=engine.route(via).then(()=>false,error=>error.code==='CANCELLED');
  await engine.cancelActiveRoute();
  assert(await obsolete,'obsolete JS request not rejected');

  // Corruption of a new fixture candidate exercises the real hash gate and releases it.
  await port.releaseGraph();
  const beforeBad=await snapshot();
  await control.armCorruption();
  const corrupt=await port.readiness();
  assert(corrupt.state==='graph-corrupt','corrupt graph accepted');
  const afterBad=await snapshot();
  assert(!afterBad.active&&afterBad.acquired===beforeBad.acquired+1&&afterBad.released===beforeBad.released+1,'corrupt lease leaked');
  assert(await engine.isReady(),'recovery graph unavailable');

  const timings=[];
  measurements.length=0;
  for(let i=0;i<30;i++){
    const t=global.performance.now();
    const p=await engine.route(request);
    assert(p.graphSha256===graph&&p.geometry.length>5,'empty or wrong graph route');
    timings.push(global.performance.now()-t);
  }
  assert(measurements.length===30,'native measurement count');
  const warm=await snapshot();
  const old=JSON.parse(await native.readiness());
  await port.releaseGraph();
  const released=await snapshot();
  assert(!released.active&&released.released===warm.released+1,'warm lease not released');
  const fresh=JSON.parse(await native.readiness());
  const reacquired=await snapshot();
  assert(fresh.graphEpoch>old.graphEpoch&&fresh.graphSha256===old.graphSha256&&reacquired.leaseId!==warm.leaseId,'lease reacquisition');
  const again=await engine.route(request);
  assert(again.distanceMeters>0,'route after release');
  await port.releaseGraph();
  const final=await snapshot();
  assert(!final.active&&final.acquired===final.released,'lease count mismatch');
  return {distanceMeters:plan.distanceMeters,legs:plan.legs.length,geometry:plan.geometry.length,graph:plan.graphSha256,
    timings,nativeMeasurements:measurements.slice(0,30),coldReadyMs,baselinePssKb:baseline.pssKb,warmPssKb:warm.pssKb,afterReleasePssKb:final.pssKb,
    remainingEngineDurationSeconds:duration,leasesAcquired:final.acquired,leasesReleased:final.released,graphEpoch:fresh.graphEpoch,
    admission:true,cancellation:true,staleResultRejected:true,corruptionRejected:true,leaseReacquired:true,outsideRejected:true,strictSnapRejected:true};
}
function Proof(){
  const [result,setResult]=useState('RUNNING');
  useEffect(()=>{run().then(r=>{const proof=JSON.stringify(r);
    const count=Math.ceil(proof.length/1500);
    for(let i=0;i<count;i++){
      console.info('BUSHMESH_RN_ROUTING_PROOF_CHUNK '+i+'/'+count+':'+proof.slice(i*1500,(i+1)*1500));
    }
    setResult('BRIDGE_PROOF_PASS');}).catch(e=>{console.error('BUSHMESH_RN_ROUTING_FAIL '+String(e));setResult('BRIDGE_PROOF_FAIL '+String(e));});},[]);
  return <View><Text accessibilityLabel={result}>{result}</Text></View>;
}
AppRegistry.registerComponent('BushMeshRoutingBridgeProof',()=>Proof);
