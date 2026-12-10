import type {ConvoyMapScene, ConvoyMapOverlay} from '../convoyMapModel';
import type {MapBounds, MapCoordinate} from '../offlineMapPacks';
import type {FieldChannelPosition} from '../fieldChannelPositionAdapter';

export type RendererKind = 'vector' | 'raster';
export type CameraMode = 'free' | 'follow-self' | 'follow-vehicle' | 'frame-convoy';
export type CameraOrientation = 'north-up' | 'heading-up';
export type ScreenPoint = {x: number; y: number};
export type RendererPadding = {top: number; right: number; bottom: number; left: number};
export interface RendererCamera {
  center: MapCoordinate;
  // Canonical 256px Mercator zoom, not a native MapLibre zoom.
  zoom: number;
  bearingDegrees: number;
  pitchDegrees: number;
  mode: CameraMode;
  orientation: CameraOrientation;
}
export interface RendererScene {
  revision: number;
  authorisedScene: ConvoyMapScene;
  liveFieldPositions: readonly FieldChannelPosition[];
  diagnosticFieldPositions: readonly FieldChannelPosition[];
  overlays: readonly ConvoyMapOverlay[];
  selectedFeatureId: string | null;
}
export type FeatureKind = 'self' | 'authorised-vehicle' | 'field-vehicle' |
  'diagnostic-vehicle' | 'waypoint' | 'route' | 'mapped-place' | 'mapped-road';
export interface RendererFeatureHit {
  kind: FeatureKind;
  featureId: string;
  coordinate: MapCoordinate;
  label: string | null;
}
export interface RendererPressEvent {
  rendererGeneration: number;
  coordinate: MapCoordinate;
  screenPoint: ScreenPoint;
  hits: readonly RendererFeatureHit[];
}
export interface RendererCapabilities {
  rotation: boolean;
  pitch: boolean;
  featureQueries: boolean;
  vectorLabels: boolean;
}
export interface RendererHealth {
  generation: number;
  kind: RendererKind;
  phase: 'initialising' | 'ready' | 'degraded' | 'failed';
  capabilities: RendererCapabilities;
  packId: string | null;
  errorCode?: string;
}
export interface VerifiedRenderPackage {
  packId: string;
  layerProfile: 'tippecanoe' | 'openmaptiles';
  version: string;
  handleId: string;
  manifestSha256: string;
  dayStyle: string;
  nightStyle: string;
  bounds: MapBounds;
  minZoom: number;
  maxZoom: number;
  attribution: string;
  // Explicitly not a production package receipt.
  feasibilityOnly: true;
}
export interface RendererEvents {
  onPress(event: RendererPressEvent): void;
  onLongPress(event: RendererPressEvent): void;
  onCameraChanged(event: {
    rendererGeneration: number;
    camera: RendererCamera;
    reason: 'gesture' | 'command';
    sequence: number;
  }): void;
  onHealthChanged(health: RendererHealth): void;
}
export interface RendererHandle {
  setCamera(camera: RendererCamera, animated: boolean): void;
  fitBounds(bounds: MapBounds, padding: RendererPadding): void;
  project(coordinate: MapCoordinate): Promise<ScreenPoint | null>;
  unproject(point: ScreenPoint): Promise<MapCoordinate | null>;
  queryFeatures(point: ScreenPoint): Promise<readonly RendererFeatureHit[]>;
}
