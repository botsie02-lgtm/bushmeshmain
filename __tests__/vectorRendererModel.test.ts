import {buildConvoyMapScene} from '../src/maps/convoyMapModel';
import {nativeZoom,canonicalZoom,lngLat,coordinate,overlayFeatures,bearing,recordEvidenceFrame,meetsOverviewEvidence,recordNativeEvidenceFrame,isCurrentOperationalFeature} from '../src/maps/vector/rendererModel';
import type {RendererScene} from '../src/maps/vector/rendererContract';
test('explicit coordinate and zoom conventions round trip',()=>{
  const c={latitude:-37.053,longitude:146.088};
  expect(lngLat(c)).toEqual([146.088,-37.053]);
  expect(coordinate(lngLat(c))).toEqual(c);
  expect(canonicalZoom(nativeZoom(13))).toBe(13);
  expect(bearing(-90)).toBe(270);
});
test('field provenance separate; invalid route cannot bridge a gap',()=>{
  const now=10000;
  const fix={latitude:-37.05,longitude:146.08,receivedAtMs:now,headingDegrees:0};
  const scene:RendererScene={revision:1,authorisedScene:buildConvoyMapScene(fix,[{id:'a',label:'A',position:fix}],now),
    liveFieldPositions:[{id:'a',label:'Field A',coordinate:fix,receivedAtMs:now,accuracyMeters:null,simulated:false,trust:'unverified-channel'}],
    diagnosticFieldPositions:[],selectedFeatureId:null,
    overlays:[{id:'bad',kind:'route',label:'bad',points:[fix,{latitude:NaN,longitude:0},fix]}]};
  const f=overlayFeatures(scene).features;
  expect(f.map(x=>x.id)).toEqual(['self:self','authorised-vehicle:a','field-vehicle:a']);
  expect(f.every(x=>isCurrentOperationalFeature(x,1))).toBe(true);
  expect(f.every(x=>!isCurrentOperationalFeature(x,2))).toBe(true);
});

test('fixture readiness rejects missing symbols and requires distinct successful full frames',()=>{
  const good={roads:1664,labels:2,spriteFeatures:1,vehicles:3,routes:1};
  expect(meetsOverviewEvidence({...good,spriteFeatures:0})).toBe(false);
  expect(meetsOverviewEvidence({...good,labels:0})).toBe(false);
  expect(meetsOverviewEvidence({...good,roads:0})).toBe(false);
  expect(meetsOverviewEvidence({...good,vehicles:2})).toBe(false);
  expect(meetsOverviewEvidence({...good,routes:0})).toBe(false);
  expect(meetsOverviewEvidence(good)).toBe(true);
  let s={lastFrame:0,consecutive:0};
  s=recordEvidenceFrame(s,1,false);expect(s.consecutive).toBe(0);
  s=recordEvidenceFrame(s,2,true);expect(s.consecutive).toBe(1);
  expect(recordEvidenceFrame(s,2,true)).toBe(s);
  s=recordEvidenceFrame(s,3,false);expect(s.consecutive).toBe(0);
  s=recordEvidenceFrame(s,4,true);expect(s.consecutive).toBe(1);
  s=recordEvidenceFrame(s,5,true);expect(s.consecutive).toBe(2);
  expect(recordEvidenceFrame(s,4,false)).toBe(s);
});

test('native readiness cannot join duplicate, stale instance or different style epoch samples',()=>{
  let s={instance:0,styleEpoch:0,lastFrame:0,consecutive:0};
  s=recordNativeEvidenceFrame(s,{instance:5,styleEpoch:1,frame:4},true);
  expect(s.consecutive).toBe(1);
  expect(recordNativeEvidenceFrame(s,{instance:5,styleEpoch:1,frame:4},true)).toBe(s);
  s=recordNativeEvidenceFrame(s,{instance:5,styleEpoch:2,frame:1},true);
  expect(s.consecutive).toBe(1);
  expect(recordNativeEvidenceFrame(s,{instance:5,styleEpoch:1,frame:99},true)).toBe(s);
  s=recordNativeEvidenceFrame(s,{instance:6,styleEpoch:1,frame:3},true);
  expect(s.consecutive).toBe(1);
  expect(recordNativeEvidenceFrame(s,{instance:5,styleEpoch:9,frame:99},true)).toBe(s);
  s=recordNativeEvidenceFrame(s,{instance:6,styleEpoch:1,frame:5},false);
  expect(s.consecutive).toBe(0);
  s=recordNativeEvidenceFrame(s,{instance:6,styleEpoch:1,frame:8},true);
  s=recordNativeEvidenceFrame(s,{instance:6,styleEpoch:1,frame:9},true);
  expect(s.consecutive).toBe(2);
});

test('operational route and moved point carry the same actual scene revision; stale geometry cannot be selected',()=>{
  const now=10000;
  const fix={latitude:-37.05,longitude:146.08,receivedAtMs:now,headingDegrees:0};
  const moved={...fix,latitude:-37.046};
  const scene:RendererScene={revision:2,authorisedScene:buildConvoyMapScene(fix,[{id:'a',label:'A',position:moved}],now),
    liveFieldPositions:[],diagnosticFieldPositions:[],selectedFeatureId:'a',
    overlays:[{id:'route',kind:'route',label:'Route',points:[fix,moved]}]};
  const features=overlayFeatures(scene).features;
  const point=features.find(f=>f.id==='authorised-vehicle:a')!;
  const route=features.find(f=>f.id==='line:route')!;
  expect(point.geometry).toEqual({type:'Point',coordinates:lngLat(moved)});
  expect(route.geometry).toEqual({type:'LineString',coordinates:[lngLat(fix),lngLat(moved)]});
  expect(isCurrentOperationalFeature(point,2)).toBe(true);
  expect(isCurrentOperationalFeature(route,2)).toBe(true);
  expect(isCurrentOperationalFeature({...point,properties:{...point.properties,sceneRevision:1}},2)).toBe(false);
  expect(isCurrentOperationalFeature({...route,properties:{...route.properties,sceneRevision:'2'}},2)).toBe(false);
  expect(isCurrentOperationalFeature({...point,properties:null},2)).toBe(false);
});
