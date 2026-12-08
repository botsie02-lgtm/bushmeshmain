import type {Coordinate} from '../convoy/convoy';
import {isOfflineMapPackReady, type OfflineMapPack} from '../maps/offlineMapPacks';

/** Exact interval union for linear geometry segments and declared map rectangles.
 * Conservatively rejects dateline crossings; does not prove actual tile content.
 */
export function routeSegmentsCovered(
  geometry: readonly Coordinate[],
  packs: readonly OfflineMapPack[],
): boolean {
  const ready = packs.filter(isOfflineMapPackReady);
  if (geometry.length < 2 || !ready.length) return false;
  for (let i = 1; i < geometry.length; i++) {
    const a = geometry[i - 1], b = geometry[i];
    if (![a.latitude,a.longitude,b.latitude,b.longitude].every(Number.isFinite) ||
        Math.abs(a.latitude)>90 || Math.abs(b.latitude)>90 ||
        Math.abs(a.longitude)>180 || Math.abs(b.longitude)>180 ||
        Math.abs(b.longitude-a.longitude)>180) return false;
    const spans: Array<[number,number]> = [];
    for (const pack of ready) {
      const {west,east,south,north} = pack.bounds;
      const ranges = west <= east ? [[west,east]] : [[west,180],[-180,east]];
      for (const [w,e] of ranges) {
        let lo=0, hi=1;
        const clip = (origin:number, delta:number, min:number, max:number) => {
          if (delta===0) return origin>=min && origin<=max;
          const t1=(min-origin)/delta, t2=(max-origin)/delta;
          lo=Math.max(lo,Math.min(t1,t2)); hi=Math.min(hi,Math.max(t1,t2));
          return lo<=hi;
        };
        if (clip(a.longitude,b.longitude-a.longitude,w,e) &&
            clip(a.latitude,b.latitude-a.latitude,south,north)) spans.push([lo,hi]);
      }
    }
    spans.sort((x,y)=>x[0]-y[0]);
    let covered=0;
    for (const [lo,hi] of spans) {
      if (lo>covered) break;
      covered=Math.max(covered,hi);
      if (covered>=1) break;
    }
    if (covered<1) return false;
  }
  return true;
}
