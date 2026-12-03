import React, {useEffect,useState} from 'react';
import {AppRegistry,Text,View,NativeModules} from 'react-native';
import {createNativeRoutingPort} from '../../src/native/NativeOfflineRouting';
import {ValhallaOfflineRouteEngine} from '../../src/navigation/valhallaOfflineEngine';
const origin={latitude:-37.053,longitude:146.088};
const destination={latitude:-37.1031962,longitude:146.2501845};
const request={start:origin,destination,via:[],profile:'car',avoid:[]};
const assert=(x,msg)=>{if(!x)throw new Error(msg);};
async function run(){
  const port=createNativeRoutingPort();
  assert(port,'missing bridge');
  const engine=new ValhallaOfflineRouteEngine(port);
  assert(await engine.isReady(),'not ready');
  const via={...request,via:[{id:'stop',label:null,latitude:-37.0795571,longitude:146.167744}]};
  const plan=await engine.route(via);
  assert(plan.legs.length===2 && plan.endpoints.length===3 && plan.geometry.length>5,'multi-leg route');
  assert(plan.graphSha256==='4217699195475d835fe8f57551483de4fad691a85f6b7778547082f0695d7f9e','graph identity');
  let rejected=false;
  try{await engine.route({...request,destination:{latitude:-37.105,longitude:146.251}});}catch(e){rejected=e.code==='ENDPOINT_DISPLACEMENT';}
  assert(rejected,'snap rejection');
  const native=NativeModules.BushMeshOfflineRouting;
  rejected=false;
  try{await native.route(JSON.stringify({...request,researchComparison:true}));}catch(e){rejected=e.code==='INVALID_REQUEST';}
  assert(rejected,'research option rejected');
  rejected=false;
  try{await engine.route({...request,start:{latitude:-34,longitude:150}});}catch(error){rejected=error.code==='OUTSIDE_COVERAGE';}
  assert(rejected,'outside coverage');
  // JS generation invalidation is deterministic even if JNI completes before cancellation reaches native.
  const obsolete=engine.route(via).then(()=>false,error=>error.code==='CANCELLED');
  await engine.cancelActiveRoute();
  assert(await obsolete,'obsolete bridge request not rejected');
  const timings=[];
  for(let i=0;i<30;i++){const t=global.performance.now();const p=await engine.route(request);assert(p.geometry.length>5,'empty route');timings.push(global.performance.now()-t);}
  const old=JSON.parse(await native.readiness());
  await port.releaseGraph();
  const fresh=JSON.parse(await native.readiness());
  assert(fresh.graphEpoch>old.graphEpoch && fresh.graphSha256===old.graphSha256,'lease reacquisition');
  const again=await engine.route(request);
  assert(again.distanceMeters>0,'route after release');
  await port.releaseGraph();
  return {distanceMeters:plan.distanceMeters,legs:plan.legs.length,geometry:plan.geometry.length,graph:plan.graphSha256,timings,
    cancellation:true,leaseReacquired:true,outsideRejected:true,strictSnapRejected:true};
}
function Proof(){
  const [result,setResult]=useState('RUNNING');
  useEffect(()=>{run().then(r=>{console.info('BUSHMESH_RN_ROUTING_PROOF '+JSON.stringify(r));setResult('BRIDGE_PROOF_PASS');}).catch(e=>{console.error('BUSHMESH_RN_ROUTING_FAIL '+String(e));setResult('BRIDGE_PROOF_FAIL '+String(e));});},[]);
  return <View><Text accessibilityLabel={result}>{result}</Text></View>;
}
AppRegistry.registerComponent('BushMeshRoutingBridgeProof',()=>Proof);
