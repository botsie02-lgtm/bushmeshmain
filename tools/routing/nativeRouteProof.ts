import {convertValhallaProof} from '../../src/navigation/valhallaOfflineEngine';
import type {BushMeshRouteRequest} from '../../src/navigation/offlineRouting';

// Verified CI-native output downloaded from artifact 15675275478.
// Explicit testMatch in qualification workflow, excluded from normal Jest discovery.
const native=require('../../routing-proof-input/routing-proof.json');
const hash='4217699195475d835fe8f57551483de4fad691a85f6b7778547082f0695d7f9e';
const request:BushMeshRouteRequest={start:{latitude:-37.053,longitude:146.088},
  destination:{latitude:-37.1031962,longitude:146.2501845},via:[],profile:'car',avoid:[]};
test('actual native strict route converts into canonical plan',()=>{
  const plan=convertValhallaProof(request,native.strict,hash,'actual',1);
  expect(plan.geometry).toHaveLength(132);
  expect(plan.distanceMeters).toBe(17246);
  expect(plan.legs).toHaveLength(1);
  expect(plan.maneuvers).toHaveLength(6);
});
test('actual native via route preserves both legs, stop and manoeuvres',()=>{
  const via={...request,via:[{id:'stoneys',label:'Stoneys Road',latitude:-37.0795571,longitude:146.167744}]};
  const plan=convertValhallaProof(via,native.via,hash,'actual-via',1);
  expect(plan.legs?.map(l=>[l.startWaypointId,l.endWaypointId])).toEqual([[null,'stoneys'],['stoneys',null]]);
  expect(plan.endpoints).toHaveLength(3);
  expect(plan.geometry).toHaveLength(136);
  expect(plan.maneuvers).toHaveLength(10);
  expect(()=>convertValhallaProof(via,{...native.via,legs:[native.via.legs[0]]},hash,'bad',1)).toThrow();
});
test('actual native 300 metre research comparison cannot activate navigation',()=>{
  expect(()=>convertValhallaProof({...request,destination:{latitude:-37.105,longitude:146.251}},
    native.comparison,hash,'research',1)).toThrow();
});
