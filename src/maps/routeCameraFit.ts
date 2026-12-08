import {coordinateFromScreenOffset, isValidMapCoordinate, screenPixel, type ConvoyMapViewport} from './convoyMapModel';
import {operationalBoundsForCoordinates} from './operationalPicture';
import type {MapCoordinate} from './offlineMapPacks';

/** Independent adaptation of MapLibre RN Camera/Fit.tsx's ViewPadding pattern
 * (6941f96d1c7bc0e52847663d46935dc43e3ce2ab). Existing raster projection owns
 * all math; padding is in layout pixels, never multiplied by device density. */
export type RouteViewPadding = {top: number; right: number; bottom: number; left: number};
export function fitRouteCamera(points: readonly MapCoordinate[], viewport: ConvoyMapViewport,
  minZoom: number, maxZoom: number, padding: RouteViewPadding): {center: MapCoordinate; zoom: number} | null {
  if (points.length < 2 || points.length > 200000 || !points.every(isValidMapCoordinate) ||
      !Number.isFinite(viewport.width) || !Number.isFinite(viewport.height) ||
      !Number.isInteger(minZoom) || !Number.isInteger(maxZoom) || minZoom < 0 || maxZoom > 24 || maxZoom < minZoom ||
      Object.values(padding).some(v => !Number.isFinite(v) || v < 0) ||
      viewport.width <= padding.left + padding.right || viewport.height <= padding.top + padding.bottom) return null;
  // Bounded operational route overlay (not a replacement for native route geometry).
  if (points.length > 2048) return null;
  const anchor = operationalBoundsForCoordinates([...points])?.center;
  if (!anchor) return null;
  const targetX = (padding.left + viewport.width - padding.right) / 2;
  const targetY = (padding.top + viewport.height - padding.bottom) / 2;
  for (let zoom = maxZoom; zoom >= minZoom; zoom--) {
    const pixels = points.map(point => screenPixel(point,anchor,zoom,viewport));
    const xs = pixels.map(p => p.left), ys = pixels.map(p => p.top);
    const center = coordinateFromScreenOffset(anchor,zoom,
      (Math.min(...xs)+Math.max(...xs))/2-targetX, (Math.min(...ys)+Math.max(...ys))/2-targetY);
    if (points.every(point => {
      const p = screenPixel(point,center,zoom,viewport);
      return p.left >= padding.left && p.left <= viewport.width-padding.right &&
        p.top >= padding.top && p.top <= viewport.height-padding.bottom;
    })) return {center,zoom};
  }
  return null;
}
