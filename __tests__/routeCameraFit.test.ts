import {fitRouteCamera} from '../src/maps/routeCameraFit';
import {screenPixel} from '../src/maps/convoyMapModel';

test('route fits asymmetric unobscured raster viewport', () => {
  const points = [{latitude:-37.053,longitude:146.088},{latitude:-37.1031962,longitude:146.2501845}];
  const viewport={width:360,height:640}, padding={left:32,right:64,top:56,bottom:140};
  const fit=fitRouteCamera(points,viewport,3,20,padding);
  expect(fit).not.toBeNull();
  for(const point of points) {
    const p=screenPixel(point,fit!.center,fit!.zoom,viewport);
    expect(p.left).toBeGreaterThanOrEqual(padding.left);
    expect(p.left).toBeLessThanOrEqual(viewport.width-padding.right);
    expect(p.top).toBeGreaterThanOrEqual(padding.top);
    expect(p.top).toBeLessThanOrEqual(viewport.height-padding.bottom);
  }
  expect(fitRouteCamera(points,{width:50,height:50},3,20,padding)).toBeNull();
  expect(fitRouteCamera([{latitude:NaN,longitude:0},points[0]],viewport,3,20,padding)).toBeNull();
});

test('dateline route frames the short span', () => {
  const points=[{latitude:-37,longitude:179.95},{latitude:-37.01,longitude:-179.95}];
  const fit=fitRouteCamera(points,{width:360,height:640},2,20,{top:20,right:40,bottom:80,left:20});
  expect(fit).not.toBeNull();
  expect(Math.abs(fit!.center.longitude)).toBeGreaterThan(179);
  expect(fit!.zoom).toBeGreaterThan(8);
});
