import type {Feature, FeatureCollection, Geometry} from 'geojson';
import {isValidMapCoordinate} from '../convoyMapModel';
import type {MapCoordinate} from '../offlineMapPacks';
import type {RendererCamera, RendererScene} from './rendererContract';

export const lngLat = (c: MapCoordinate): [number, number] => [c.longitude, c.latitude];
export const coordinate = (p: readonly number[]): MapCoordinate => ({longitude: p[0], latitude: p[1]});
// 512px native world versus the existing 256px raster world. Physical equivalence
// still needs measurement on the target device and is not a qualification claim.
export const nativeZoom = (zoom: number): number => zoom - 1;
export const canonicalZoom = (zoom: number): number => zoom + 1;
export const bearing = (value: number): number => ((value % 360) + 360) % 360;

export function nativeCamera(camera: RendererCamera) {
  return {center: lngLat(camera.center), zoom: nativeZoom(camera.zoom),
    bearing: bearing(camera.bearingDegrees), pitch: camera.pitchDegrees};
}

export function overlayFeatures(scene: RendererScene): FeatureCollection {
  const features: Feature<Geometry>[] = [];
  for (const p of scene.authorisedScene.points) {
    if (!isValidMapCoordinate(p.coordinate)) continue;
    const kind = p.kind === 'self' ? 'self' : 'authorised-vehicle';
    features.push({type: 'Feature', id: kind + ':' + p.id,
      geometry: {type: 'Point', coordinates: lngLat(p.coordinate)},
      properties: {featureId: p.id, kind, label: p.label,
        lastKnown: p.lastKnown, ageSeconds: p.ageSeconds,
        selected: p.id === scene.selectedFeatureId}});
  }
  for (const [kind, positions] of [
    ['field-vehicle', scene.liveFieldPositions],
    ['diagnostic-vehicle', scene.diagnosticFieldPositions],
  ] as const) {
    for (const p of positions) {
      if (p.trust !== 'unverified-channel' || p.simulated ||
          !isValidMapCoordinate(p.coordinate)) continue;
      features.push({type: 'Feature', id: kind + ':' + p.id,
        geometry: {type: 'Point', coordinates: lngLat(p.coordinate)},
        properties: {featureId: p.id, kind, label: p.label,
          lastKnown: p.freshness === 'stale' || p.freshness === 'lost',
          selected: p.id === scene.selectedFeatureId}});
    }
  }
  for (const o of scene.overlays) {
    // Do not bridge a corrupt coordinate or generate a line across a gap.
    if (!o.points.length || !o.points.every(isValidMapCoordinate)) continue;
    const line = o.points.length > 1 &&
      ['route','trail','imported-route'].includes(o.kind);
    if (line) {
      features.push({type: 'Feature', id: 'line:' + o.id,
        geometry: {type: 'LineString', coordinates: o.points.map(lngLat)},
        properties: {kind: 'route', featureId: o.id, label: o.label, overlayKind: o.kind}});
    } else {
      o.points.forEach((p, i) => features.push({type: 'Feature', id: 'point:' + o.id + ':' + i,
        geometry: {type: 'Point', coordinates: lngLat(p)},
        properties: {kind: 'waypoint', featureId: o.id, label: o.label, overlayKind: o.kind}}));
    }
  }
  return {type: 'FeatureCollection', features};
}

/** A qualification sample is attributable to one distinct native full-frame event. */
export function recordEvidenceFrame(state: {lastFrame: number; consecutive: number}, frame: number, accepted: boolean) {
  if (frame <= state.lastFrame) return state;
  return {lastFrame: frame, consecutive: accepted ? state.consecutive + 1 : 0};
}

/** Deterministic fixture overview contract, not a general cartographic requirement. */
export function meetsOverviewEvidence(e: {roads: number; labels: number; spriteFeatures: number; vehicles: number; routes: number}) {
  return e.roads > 0 && e.labels > 0 && e.spriteFeatures > 0 && e.vehicles >= 3 && e.routes > 0;
}
