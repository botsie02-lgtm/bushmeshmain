/* eslint-env jest */
const {validateRouteRequest}=require('../../../src/navigation/offlineRouting');
const {calculateRouteProgress}=require('../../../src/navigation/routeProgress');
const {routeSegmentsCovered}=require('../../../src/navigation/routeSegmentCoverage');

const start = {latitude: -37.1, longitude: 146.4};
const far = {latitude: -37.1, longitude: 146.5};
const pack = (id, west, east) => ({
  id, name:id, version:'1', bounds:{west,east,south:-37.2,north:-37},
  state:'ready', downloadedBytes:1,totalBytes:1,checksumVerified:true,
});
test('covered endpoints of original 8.87 km segment cannot hide an interior gap', () => {
  const a = pack('a',146.39,146.44999);
  const b = pack('b',146.45001,146.51);
  expect(routeSegmentsCovered([start,far],[a,b])).toBe(false);
  expect(routeSegmentsCovered([far,start],[a,b])).toBe(false);
  expect(routeSegmentsCovered([start,far],[a,pack('touching',146.44999,146.51)])).toBe(true);
  expect(routeSegmentsCovered([start,far],[a,{...b,bounds:{...b.bounds,west:146.44},checksumVerified:false}])).toBe(false);
});
test('original near-start loop never reports arrival at departure', () => {
  const geometry = [start,far,{latitude:-37.09,longitude:146.5},
    {latitude:-37.09,longitude:146.4},{latitude:-37.1001,longitude:146.4}];
  const plan = {
    id:'loop', engineId:'fixture',engineVersion:'1',createdAtMs:1,
    profile:'car',geometry,maneuvers:[],distanceMeters:20000,
    estimatedDurationSeconds:null,sourceDataVersion:'synthetic',
  };
  expect(calculateRouteProgress(plan,start,{horizontalAccuracyMeters:5}).status).not.toBe('arrived');
});
test('unknown runtime avoidance still rejected', () => {
  const request={start,destination:far,via:[],profile:'car',
    avoid:['unsupported-runtime-value']};
  expect(()=>validateRouteRequest(request)).toThrow();
});
