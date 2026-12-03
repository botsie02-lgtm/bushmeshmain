import {buildConvoyMapScene} from '../src/maps/convoyMapModel';
import {nativeZoom,canonicalZoom,lngLat,coordinate,overlayFeatures,bearing} from '../src/maps/vector/rendererModel';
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
});
