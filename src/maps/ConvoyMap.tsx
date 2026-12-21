import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  Image,
  BackHandler,
  LayoutChangeEvent,
  PanResponder,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';

import {BushMeshMapPackCatalogEntry} from './mapPackCatalog';
import {
  CONVOY_MAP_TILE_PIXELS,
  ConvoyMapCameraMode,
  ConvoyMapTile,
  ConvoyMapFix,
  ConvoyMapMember,
  ConvoyMapOrientation,
  ConvoyMapOverlay,
  ConvoyMapViewport,
  buildConvoyMapScene,
  coordinateFromScreenOffset,
  coordinateInManifest,
  fitConvoyZoom,
  isOfflineTileUri,
  isValidMapCoordinate,
  mapPackBoundsCenter,
  mapAccuracyRadiusPixels,
  planConvoyMapTiles,
  resolveConvoyMapCamera,
  screenPixel,
  selectRenderableMapPack,
  stabilizeConvoyMapCamera,
} from './convoyMapModel';
import {MapCoordinate} from './offlineMapPacks';
import {fitRouteCamera} from './routeCameraFit';
import {OperationalVectorMap, operationalVectorAvailable} from './vector/OperationalVectorMap';
import type {RendererCamera, RendererScene, RendererPressEvent} from './vector/rendererContract';
import {nativeOfflineTileSource} from './nativeOfflineTileSource';
import {BUILTIN_AUSTRALIA_ID} from '../native/NativeMapPacks';
import {tileIntersectsMapPack} from './convoyMapModel';
import type {FieldChannelPosition} from './fieldChannelPositionAdapter';
import {BoundedOfflineTileQueue, tileRequestsNearestCentre} from './offlineTileQueue';
import {projectOfflinePolyline} from './offlineTrackProjection';
import {colors} from '../theme/colors';
import {distanceMeters, formatDistance, compassDirection} from '../convoy/convoy';
import {operationalBoundsForCoordinates} from './operationalPicture';
import type {MapBrowsingCamera} from '../persistence/mapStateSnapshot';

export type ConvoyMapTileSource = {
  isAvailable: () => boolean;
  /** Return only a locally readable file/content URI or data-image URI. Never HTTP(S). */
  readTile: (tile: {
    pack: BushMeshMapPackCatalogEntry;
    z: number;
    x: number;
    y: number;
  }) => Promise<string | null>;
};

export type ConvoySettingsPage = 'hub' | 'display' | 'offline' | 'radio' | 'gps' | 'convoy' | 'speech' | 'navigation';
export type ConvoyMapMicrophone = {
  label: string;
  phase: string;
  detail: string;
  level: number | null;
  active: boolean;
  needsDestination: boolean;
  onPress: () => void;
  onCancel: () => void;
};
export type OperationalMapControls = {
  onOpenConvoy: () => void;
  onOpenApplicationSettings?: () => void;
  applicationSettingsVisible?: boolean;
  /** Legacy preview/test-only port. Production Convoy supplies microphone. */
  onOpenRadio?: () => void;
  onOpenConversation?: (scope: import('../screens/radioMessenger/messengerModel').RadioConversationScope) => void;
  onManageMapPacks?: () => void;
  integratedMicrophone?: boolean;
  microphone?: ConvoyMapMicrophone;
  trackingSharing?: {label: string; onStop: () => void};
  incomingMessageOverlay?: React.ReactNode;
  informationalQuickMessages?: React.ReactNode;
  verifiedOperationalInput?: import('../convoy/verifiedOperationalOverview').VerifiedOperationalInput | null;
  onChangeFormationGapThresholds?: (cautionMeters: number, criticalMeters: number) => void;
  verifiedOverviewPanel?: React.ReactNode;
  settingsPanels?: Partial<Record<ConvoySettingsPage, React.ReactNode>>;
  onSettingsPageChange?: (page: ConvoySettingsPage | null) => void;
  settingsPage?: ConvoySettingsPage | null;
  /** Local user-authored waypoint controls; no additional location provider. */
  onSaveWaypoint?: (coordinate: MapCoordinate) => void;
  waypointSavingEnabled?: boolean;
  onSelectDestination?: (coordinate: MapCoordinate) => void;
  navigationSummary?: string;
  preferredMapId?: string | null;
  settingsSaving?: boolean;
  onMapPreference?: (id: string | null) => void;
  preferredOrientation?: ConvoyMapOrientation;
  onOrientationPreference?: (orientation: ConvoyMapOrientation) => void;
};

export type ConvoyMapProps = {
  /** Only the Convoy tab opts into the edge-to-edge presentation. */
  operationalControls?: OperationalMapControls;
  restoredBrowsingCamera?: MapBrowsingCamera | null;
  onBrowsingCameraChange?: (camera: MapBrowsingCamera) => void;
  /** Null means no active convoy: member coordinates are deliberately withheld. */
  activeConvoyId: string | null;
  /** The caller, not the map, must perform active-convoy membership authorisation. */
  authorisedMembers: readonly ConvoyMapMember[];
  selfFix: ConvoyMapFix | null;
  packCatalog: readonly BushMeshMapPackCatalogEntry[];
  tileSource?: ConvoyMapTileSource;
  overlays?: readonly ConvoyMapOverlay[];
  /** Diagnostic only. These are not authenticated convoy members. */
  fieldChannelPositions?: readonly FieldChannelPosition[];
  /** Explicitly consented, unauthenticated tracking layer, never roster data. */
  liveFieldPositions?: readonly FieldChannelPosition[];
  height?: number;
  nowMs?: number;
};

type TileLoadState = 'loading' | 'loaded' | 'missing' | 'error';

const EMPTY_OVERLAYS: readonly ConvoyMapOverlay[] = [];
const EMPTY_FIELD_POSITIONS: readonly FieldChannelPosition[] = [];

function statusLabel(ageSeconds: number): string {
  if (ageSeconds < 60) {
    return `${ageSeconds}s ago`;
  }
  if (ageSeconds < 3600) {
    return `${Math.floor(ageSeconds / 60)}m ago`;
  }
  return `${Math.floor(ageSeconds / 3600)}h ago`;
}

function MapButton({label, onPress, selected = false, disabled = false}: {
  label: string;
  onPress: () => void;
  selected?: boolean;
  disabled?: boolean;
}): React.JSX.Element {
  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{selected, disabled}}
      disabled={disabled}
      style={[styles.button, selected && styles.selectedButton, disabled && {opacity: 0.5}]}
      onPress={onPress}>
      <Text style={[styles.buttonText, selected && styles.selectedText]}>{label}</Text>
    </TouchableOpacity>
  );
}

/** Keep the primary map actions visible while secondary content remains discoverable.
 * Unmounting the options resets expansion; operational state belongs to the caller. */
function MapOptionsSection({label, children}: {label: string; children: React.ReactNode}) {
  const [expanded, setExpanded] = useState(false);
  return <View style={styles.optionsSection}>
    <TouchableOpacity accessibilityRole="button" accessibilityLabel={label}
      accessibilityState={{expanded}} style={styles.optionsSectionButton}
      onPress={() => setExpanded(value => !value)}>
      <Text style={styles.optionsSectionLabel}>{label}</Text>
      <Text importantForAccessibility="no" style={styles.settingsLabel}>{expanded ? '−' : '+'}</Text>
    </TouchableOpacity>
    {expanded ? <View style={styles.optionsSectionBody}>{children}</View> : null}
  </View>;
}

/**
 * A functional, offline-only geographic viewport. No network tile fallback.
 *
 * A verified archive and the existing Android PMTiles/MBTiles reader are
 * distinct prerequisites; neither is replaced by this view. Without both,
 * the renderer fails closed and shows positions rather than fake imagery.
 */
export function ConvoyMap({
  activeConvoyId,
  authorisedMembers,
  selfFix,
  packCatalog,
  tileSource = nativeOfflineTileSource,
  overlays = EMPTY_OVERLAYS,
  fieldChannelPositions = EMPTY_FIELD_POSITIONS,
  liveFieldPositions = EMPTY_FIELD_POSITIONS,
  height = 350,
  nowMs,
  operationalControls,
  restoredBrowsingCamera,
  onBrowsingCameraChange,
}: ConvoyMapProps): React.JSX.Element {
  const [optionsOpen, setOptionsOpen] = useState(false);
  const [vectorRequested, setVectorRequested] = useState(false);
  const [vectorNight, setVectorNight] = useState(false);
  const vectorRevision = useRef(0);
  const [clockMs, setClockMs] = useState(() => nowMs ?? Date.now());
  const [viewport, setViewport] = useState<ConvoyMapViewport>({width: 320, height});
  const [cameraMode, setCameraMode] = useState<ConvoyMapCameraMode>('follow-self');
  const [orientation, setOrientation] = useState<ConvoyMapOrientation>(operationalControls?.preferredOrientation ?? 'north-up');
  const [requestedPackId, setRequestedPackId] = useState<string | null>(operationalControls?.preferredMapId ?? null);
  const applicationSettingsVisible = operationalControls?.applicationSettingsVisible === true;
  const settingsPage = applicationSettingsVisible ? null : operationalControls?.settingsPage ?? null;
  const onSettingsPageChange = operationalControls?.onSettingsPageChange;
  const microphone = operationalControls?.microphone;
  const [cameraNotice, setCameraNotice] = useState('');
  useEffect(() => {
    if (!cameraNotice) return;
    const timer = setTimeout(() => setCameraNotice(''), 5000);
    return () => clearTimeout(timer);
  }, [cameraNotice]);
  useEffect(() => {
    if (operationalControls?.preferredOrientation) setOrientation(operationalControls.preferredOrientation);
  }, [operationalControls?.preferredOrientation]);
  useEffect(() => {
    if (operationalControls?.preferredMapId !== undefined) setRequestedPackId(operationalControls.preferredMapId);
  }, [operationalControls?.preferredMapId]);
  useEffect(() => {
    if (applicationSettingsVisible || (!settingsPage && !optionsOpen)) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (settingsPage) onSettingsPageChange?.(settingsPage === 'hub' ? null : 'hub');
      else setOptionsOpen(false);
      return true;
    });
    return () => sub.remove();
  }, [applicationSettingsVisible, settingsPage, optionsOpen, onSettingsPageChange]);
  const changeSettings = (page: ConvoySettingsPage | null) => {
    setOptionsOpen(false);
    onSettingsPageChange?.(page);
  };
  const [showFieldPositions, setShowFieldPositions] = useState(false);
  const [fieldFollowId, setFieldFollowId] = useState<string | null>(null);
  const [fieldFrameCenter, setFieldFrameCenter] = useState<MapCoordinate | null>(null);
  const [selectedFieldId, setSelectedFieldId] = useState<string | null>(null);
  const [zoom, setZoom] = useState(operationalControls && !selfFix ? 3 : 13);
  const [manualCenter, setManualCenter] = useState<MapCoordinate | null>(null);
  const [uris, setUris] = useState<Record<string, string>>({});
  const [tileState, setTileState] = useState<Record<string, TileLoadState>>({});
  const tileQueueRef = useRef<BoundedOfflineTileQueue<ConvoyMapTile> | null>(null);
  const activeScopeRef = useRef<string | null>(null);
  const stableCameraRef = useRef<ReturnType<typeof resolveConvoyMapCamera> | null>(null);
  const lastFixRef = useRef<ConvoyMapFix | null>(null);
  const restoredCameraRef = useRef(false);

  useEffect(() => {
    if (restoredCameraRef.current || !restoredBrowsingCamera) return;
    restoredCameraRef.current = true;
    if (selfFix || manualCenter) return;
    setManualCenter(restoredBrowsingCamera.center);
    setZoom(restoredBrowsingCamera.zoom);
    setCameraMode('free');
  }, [restoredBrowsingCamera, selfFix, manualCenter]);

  useEffect(() => {
    if (nowMs !== undefined) {
      setClockMs(nowMs);
      return;
    }
    const interval = setInterval(() => setClockMs(Date.now()), 10_000);
    return () => clearInterval(interval);
  }, [nowMs]);

  useEffect(() => {
    if (isValidMapCoordinate(selfFix) && Number.isFinite(selfFix.receivedAtMs)) {
      lastFixRef.current = selfFix;
    }
  }, [selfFix]);
  const effectiveSelf = selfFix ?? lastFixRef.current;
  const scene = useMemo(
    () => buildConvoyMapScene(
      effectiveSelf,
      activeConvoyId === null ? [] : authorisedMembers,
      nowMs ?? clockMs,
    ),
    [effectiveSelf, activeConvoyId, authorisedMembers, nowMs, clockMs],
  );
  const builtIn = useMemo(() => selectRenderableMapPack(packCatalog, BUILTIN_AUSTRALIA_ID), [packCatalog]);
  const overview = useMemo(() => builtIn ? mapPackBoundsCenter(builtIn.manifest) : null, [builtIn]);
  const liveFields = useMemo(() => liveFieldPositions.filter(field => !field.simulated && field.trust === 'unverified-channel' &&
    isValidMapCoordinate(field.coordinate)), [liveFieldPositions]);
  // A 180-second sender can legitimately go stale between reports. Keep its
  // last known point in view, but only treat fresh coordinates as live follow.
  const followTarget = liveFields.find(f => f.id === fieldFollowId &&
    (f.freshness === 'recent' || f.freshness === 'stale'));
  const followStatus = followTarget && (followTarget.freshness === 'stale'
    ? 'Follow paused · last known position · ' : 'Following · ') + followTarget.label;
  const selectedField = liveFields.find(f => f.id === selectedFieldId);
  useEffect(() => {
    if (fieldFollowId && !followTarget) {setFieldFollowId(null); setCameraMode('follow-self');}
    if (selectedFieldId && !selectedField) setSelectedFieldId(null);
    if (fieldFrameCenter && !liveFieldPositions.length) {setFieldFrameCenter(null); setCameraMode('follow-self');}
  }, [fieldFollowId, followTarget, selectedFieldId, selectedField, fieldFrameCenter, liveFieldPositions.length]);
  const requestedCamera = useMemo(
    () => followTarget || fieldFrameCenter ? resolveConvoyMapCamera(scene, 'free', 'north-up', followTarget?.coordinate ?? fieldFrameCenter) :
      resolveConvoyMapCamera(scene, cameraMode, orientation, manualCenter ?? overview),
    [scene, cameraMode, orientation, manualCenter, overview, followTarget, fieldFrameCenter],
  );
  const camera = useMemo(() => {
    const next = stabilizeConvoyMapCamera(stableCameraRef.current, requestedCamera, zoom);
    stableCameraRef.current = next;
    return next;
  }, [requestedCamera, zoom]);
  const center = camera.center;
  const readyPacks = useMemo(() => packCatalog.filter(entry => selectRenderableMapPack([entry], entry.manifest.id) !== null), [packCatalog]);
  const pack = useMemo(() => {
    if (!builtIn) return selectRenderableMapPack(packCatalog, requestedPackId);
    const selected = readyPacks.find(entry => entry.manifest.id === requestedPackId);
    if (selected && center && coordinateInManifest(center, selected.manifest)) return selected;
    return readyPacks.filter(entry => entry !== builtIn && center && coordinateInManifest(center, entry.manifest) &&
      zoom >= entry.manifest.minZoom && zoom <= entry.manifest.maxZoom)
      .sort((a, b) => b.manifest.maxZoom - a.manifest.maxZoom)[0] ?? builtIn;
  }, [builtIn, packCatalog, readyPacks, requestedPackId, center, zoom]);
  const manualMapAvailable = !requestedPackId || readyPacks.some(entry => entry.manifest.id === requestedPackId);
  const mapSelectionLabel = !requestedPackId ? 'Automatic selection' :
    manualMapAvailable ? 'Manual preference' : 'Saved map unavailable · automatic fallback';
  const maxDisplayZoom = builtIn ? Math.max(builtIn.manifest.maxZoom + 7, ...readyPacks.map(entry => entry.manifest.maxZoom)) : pack?.manifest.maxZoom ?? 20;
  const displayZoom = useMemo(() => {
    if (!pack) {
      return zoom;
    }
    if (cameraMode !== 'frame-convoy' || !center) {
      return Math.max(builtIn?.manifest.minZoom ?? pack.manifest.minZoom, Math.min(maxDisplayZoom, zoom));
    }
    return fitConvoyZoom(
      (scene.points.some(point => !point.lastKnown)
        ? scene.points.filter(point => !point.lastKnown)
        : scene.points
      ).map(point => point.coordinate),
      center,
      viewport,
      pack.manifest.minZoom,
      pack.manifest.maxZoom,
    );
  }, [pack, builtIn, maxDisplayZoom, cameraMode, center, zoom, scene, viewport]);

  const vectorCoverage = !!center && center.latitude >= -37.55 && center.latitude <= -36.65 &&
    center.longitude >= 146.05 && center.longitude <= 147.65;
  const useVector = !!operationalControls && vectorRequested && operationalVectorAvailable() && vectorCoverage && !showFieldPositions;
  const vectorScene = useMemo<RendererScene>(() => ({
    revision: ++vectorRevision.current, authorisedScene: scene,
    liveFieldPositions: liveFields.filter(field => Number.isFinite(field.receivedAtMs) &&
      field.receivedAtMs <= (nowMs ?? clockMs) + 30000).slice(0,44).map(field => ({...field, label: 'UNVERIFIED RADIO · '+field.label})),
    // Keep the restricted diagnostic display on the raster path.
    diagnosticFieldPositions: [], overlays, selectedFeatureId: selectedFieldId,
  }), [scene, liveFields, nowMs, clockMs, overlays, selectedFieldId]);
  const vectorCamera: RendererCamera | null = center ? {
    center, zoom: displayZoom, bearingDegrees: -camera.rotationDegrees, pitchDegrees: 0,
    mode: followTarget?.freshness === 'recent' ? 'follow-vehicle' : cameraMode, orientation,
  } : null;
  const vectorPress = (event: RendererPressEvent) => {
    if (optionsOpen || settingsPage || applicationSettingsVisible || !isValidMapCoordinate(event.coordinate)) return;
    const fieldHit = event.hits.find(hit => hit.kind === 'field-vehicle' && liveFields.some(field => field.id === hit.featureId));
    if (fieldHit) {setSelectedFieldId(fieldHit.featureId);setOptionsOpen(true);return;}
    // Only rendered geographic hits (or an intentional long press at the
    // coordinate supplied by the native map) can enter local destination UI.
    if (event.hits.some(hit => hit.kind === 'mapped-place' || hit.kind === 'mapped-road' || hit.kind === 'waypoint')) {
      operationalControls?.onSelectDestination?.(event.coordinate);
    }
  };
  useEffect(() => {
    if (fieldFollowId || fieldFrameCenter || cameraMode !== 'free' || !manualCenter || !onBrowsingCameraChange) return;
    const handle = setTimeout(() => onBrowsingCameraChange({center: manualCenter, zoom: displayZoom}), 350);
    return () => clearTimeout(handle);
  }, [cameraMode, manualCenter, displayZoom, onBrowsingCameraChange, fieldFollowId, fieldFrameCenter]);

  const tiles = useMemo(() => {
    if (!pack || !center) return [];
    if (!builtIn) return planConvoyMapTiles(pack, center, displayZoom, viewport, camera.rotationDegrees);
    // Plan in display coordinates, including the overview beneath regional coverage.
    const planner = {...builtIn, manifest: {...builtIn.manifest, maxZoom: maxDisplayZoom,
      ...(displayZoom <= 4 ? {bounds: {west: -180, south: -85.05112878, east: 180, north: 85.05112878}} : {})}};
    const result = planConvoyMapTiles(planner, center, displayZoom, viewport, camera.rotationDegrees);
    const seen = new Set(result.map(tile => tile.renderKey));
    for (const region of readyPacks) {
      if (region === builtIn || displayZoom < region.manifest.minZoom || displayZoom > region.manifest.maxZoom) continue;
      for (const tile of planConvoyMapTiles(region, center, displayZoom, viewport, camera.rotationDegrees)) {
        if (!seen.has(tile.renderKey)) {
          result.push(tile);
          seen.add(tile.renderKey);
        }
      }
    }
    return result;
  }, [pack, builtIn, readyPacks, maxDisplayZoom, center, displayZoom, viewport, camera.rotationDegrees]);

  const tileKeys = useMemo(
    () => [...new Set(tiles.map(tile => tile.key))],
    [tiles],
  );

  const orderedTiles = useMemo(() => {
    const ordered = tileRequestsNearestCentre(tiles, viewport.width, viewport.height);
    const seen = new Set<string>();
    return ordered.filter(tile => {
      if (seen.has(tile.key)) return false;
      seen.add(tile.key);
      return true;
    });
  }, [tiles, viewport.width, viewport.height]);

  // Archive fingerprint is scoped to the existing native verification receipt.
  // No content URI or remotely supplied path is used to request a tile.
  const artifactKey = pack?.artifact ? readyPacks.map(entry =>
    [entry.manifest.id, entry.manifest.version, entry.artifact?.sha256,
      entry.artifact?.verifiedAtMs].join('/')).join('|') + ':' + (requestedPackId ?? 'auto') : null;

  const legacyPack = builtIn ? null : pack;
  useEffect(() => {
    const queue = new BoundedOfflineTileQueue<ConvoyMapTile>(
      async tile => {
        if (!builtIn) return legacyPack ? tileSource.readTile({pack: legacyPack, z: tile.z, x: tile.x, y: tile.y}) : null;
        const candidates = readyPacks.filter(entry => requestedPackId !== BUILTIN_AUSTRALIA_ID && entry !== builtIn &&
          tile.z >= entry.manifest.minZoom && tile.z <= entry.manifest.maxZoom &&
          tileIntersectsMapPack(tile, entry.manifest))
          .sort((a, b) => Number(b.manifest.id === requestedPackId) - Number(a.manifest.id === requestedPackId) ||
            b.manifest.maxZoom - a.manifest.maxZoom);
        for (const candidate of [...candidates, builtIn]) {
          try {
            const uri = await tileSource.readTile({pack: candidate, z: tile.z, x: tile.x, y: tile.y});
            if (uri && isOfflineTileUri(uri)) return uri;
          } catch { /* Missing or corrupt optional archive: try the next local source. */ }
        }
        return null;
      },
      view => {
        setUris(view.uris);
        setTileState(previous => {
          const next: Record<string, TileLoadState> = {};
          for (const key of Object.keys(view.uris)) {
            next[key] = previous[key] === 'loaded' ? 'loaded' : 'loading';
          }
          for (const key of view.missingKeys) next[key] = 'missing';
          return next;
        });
      },
      isOfflineTileUri,
    );
    tileQueueRef.current = queue;
    return () => {
      queue.dispose();
      if (tileQueueRef.current === queue) tileQueueRef.current = null;
    };
  }, [legacyPack, builtIn, readyPacks, requestedPackId, tileSource]);

  useEffect(() => {
    const scope = artifactKey && tileSource.isAvailable() ? artifactKey : null;
    if (activeScopeRef.current !== scope) {
      activeScopeRef.current = scope;
      setUris({});
      setTileState({});
    }
    tileQueueRef.current?.update(scope, orderedTiles);
  }, [artifactKey, orderedTiles, tileSource]);

  const loadedTiles = tileKeys.filter(key => tileState[key] === 'loaded').length;
  const missingTiles = tileKeys.filter(
    key => tileState[key] === 'missing' || tileState[key] === 'error',
  ).length;
  const hasReader = tileSource.isAvailable();
  const mapStatus = !pack
    ? 'NO VERIFIED OFFLINE PACK'
    : !hasReader
      ? 'TILE READER UNAVAILABLE'
      : !center
        ? 'TAP VIEW PACK OR START GPS'
        : tiles.length === 0
        ? center && pack && !coordinateInManifest(center, pack.manifest)
          ? 'OUTSIDE VERIFIED PACK COVERAGE'
          : 'NO LOCAL TILES IN VIEW'
        : loadedTiles === tileKeys.length && tileKeys.length > 0
          ? 'OFFLINE BASEMAP READY'
          : loadedTiles > 0
            ? 'PARTIAL OFFLINE BASEMAP'
            : missingTiles > 0
              ? 'LOCAL TILES UNAVAILABLE'
              : 'LOADING OFFLINE TILES';

  const panTo = useCallback((dx: number, dy: number) => {
    if (!center) {
      return;
    }
    const angle = (-camera.rotationDegrees * Math.PI) / 180;
    const mapDx = dx * Math.cos(angle) - dy * Math.sin(angle);
    const mapDy = dx * Math.sin(angle) + dy * Math.cos(angle);
    setFieldFollowId(null); setFieldFrameCenter(null);
    setManualCenter(coordinateFromScreenOffset(center, displayZoom, mapDx, mapDy));
    setCameraMode('free');
  }, [center, displayZoom, camera.rotationDegrees]);

  // Maintain gesture continuity while React renders a new camera position.
  // Delta-based panning avoids adding cumulative displacement repeatedly.
  const livePanRef = useRef(panTo);
  livePanRef.current = panTo;
  const lastGestureRef = useRef({dx: 0, dy: 0, atMs: 0});
  const pinchRef = useRef<number | null>(null);
  const liveZoomRef = useRef<(step: number) => void>(() => undefined);
  liveZoomRef.current = step => {
    if (!center) return;
    setFieldFollowId(null); setFieldFrameCenter(null);
    setManualCenter(center);
    setCameraMode('free');
    setZoom(Math.max(builtIn?.manifest.minZoom ?? pack?.manifest.minZoom ?? 0, Math.min(maxDisplayZoom, displayZoom + step)));
  };
  const panResponder = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (event, gesture) =>
      event.nativeEvent.touches.length >= 2 || Math.abs(gesture.dx) > 8 || Math.abs(gesture.dy) > 8,
    onPanResponderGrant: () => {
      pinchRef.current = null;
      lastGestureRef.current = {dx: 0, dy: 0, atMs: 0};
    },
    onPanResponderMove: (event, gesture) => {
      const touches = event.nativeEvent.touches;
      if (touches.length >= 2) {
        const distance = Math.hypot(touches[0].pageX - touches[1].pageX, touches[0].pageY - touches[1].pageY);
        const previous = pinchRef.current;
        if (distance > 0 && previous && (distance / previous > 1.5 || previous / distance > 1.5)) {
          liveZoomRef.current(distance > previous ? 1 : -1);
          pinchRef.current = distance;
        } else if (previous === null && distance > 0) {
          pinchRef.current = distance;
        }
        lastGestureRef.current = {dx: gesture.dx, dy: gesture.dy, atMs: Date.now()};
        return;
      }
      if (pinchRef.current !== null) {
        pinchRef.current = null;
        lastGestureRef.current = {dx: gesture.dx, dy: gesture.dy, atMs: Date.now()};
        return;
      }
      const last = lastGestureRef.current;
      const atMs = Date.now();
      if (atMs - last.atMs < 32) return; // Bounded interaction updates (~30 Hz).
      const dx = gesture.dx - last.dx;
      const dy = gesture.dy - last.dy;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
        livePanRef.current(-dx, -dy);
        lastGestureRef.current = {dx: gesture.dx, dy: gesture.dy, atMs};
      }
    },
    onPanResponderRelease: (_event, gesture) => {
      if (pinchRef.current !== null) {
        pinchRef.current = null;
        lastGestureRef.current = {dx: 0, dy: 0, atMs: 0};
        return;
      }
      const last = lastGestureRef.current;
      const dx = gesture.dx - last.dx;
      const dy = gesture.dy - last.dy;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) {
        livePanRef.current(-dx, -dy);
      }
      lastGestureRef.current = {dx: 0, dy: 0, atMs: 0};
    },
    onPanResponderTerminate: () => {
      pinchRef.current = null;
      lastGestureRef.current = {dx: 0, dy: 0, atMs: 0};
    },
    onPanResponderTerminationRequest: () => true,
  }), []);

  const onLayout = (event: LayoutChangeEvent) => {
    const width = Math.round(event.nativeEvent.layout.width);
    const measuredHeight = operationalControls
      ? Math.round(event.nativeEvent.layout.height) : height;
    if (width > 0 && measuredHeight > 0 &&
        (width !== viewport.width || measuredHeight !== viewport.height)) {
      setViewport({width, height: measuredHeight});
    }
  };

  const renderPoint = (point: (typeof scene.points)[number]) => {
    if (!center) {
      return null;
    }
    const xy = screenPixel(point.coordinate, center, displayZoom, viewport);
    if (xy.left < -90 || xy.left > viewport.width + 90 ||
        xy.top < -90 || xy.top > viewport.height + 90) {
      return null;
    }
    const isSelf = point.kind === 'self';
    const stale = point.lastKnown;
    const heading = point.headingDegrees ?? 0;
    const accuracyRadius = mapAccuracyRadiusPixels(
      point.coordinate.latitude, displayZoom, point.accuracyMeters,
    );
    return (
      <View key={point.id} style={[styles.markerAnchor, {left: xy.left, top: xy.top}]}>
        {accuracyRadius !== null ? (
          <View pointerEvents="none" style={[
            styles.accuracyRing,
            {width: accuracyRadius * 2, height: accuracyRadius * 2,
              left: -accuracyRadius, top: -accuracyRadius,
              borderRadius: accuracyRadius},
          ]} />
        ) : null}
        <View style={[
          styles.marker,
          isSelf ? styles.selfMarker : styles.memberMarker,
          stale && styles.lastKnownMarker,
          point.freshness === 'lost' && styles.lostMarker,
        ]}>
          <Text style={[styles.heading, {transform: [{rotate: `${heading}deg`}]}]}>
            ▲
          </Text>
        </View>
        <View style={[styles.markerLabel, {transform: [{rotate: `${-camera.rotationDegrees}deg`}]}]}>
          <Text numberOfLines={1} style={styles.markerName}>{point.label}</Text>
          <Text style={stale ? styles.markerAgeStale : styles.markerAge}>
            {stale ? 'LAST KNOWN · ' : ''}
            {statusLabel(point.ageSeconds)}
          </Text>
        </View>
      </View>
    );
  };

  const lineElements: React.JSX.Element[] = [];
  const routeCasings: React.JSX.Element[] = [];
  const overlayPoints: React.JSX.Element[] = [];
  if (center) {
    overlays.forEach(overlay => {
      const points = projectOfflinePolyline(overlay.points, 128);
      if ((overlay.kind === 'route' || overlay.kind === 'trail' || overlay.kind === 'imported-route') &&
          points.length >= 2) {
        for (let i = 1; i < points.length; i += 1) {
          const a = screenPixel(points[i - 1], center, displayZoom, viewport);
          const b = screenPixel(points[i], center, displayZoom, viewport);
          const length = Math.hypot(b.left - a.left, b.top - a.top);
          if (length > Math.max(viewport.width, viewport.height) * 2) {
            continue;
          }
          if (overlay.kind === 'route') {
            const rotation = `${Math.atan2(b.top - a.top, b.left - a.left) * 180 / Math.PI}deg`;
            const middle = {left:(a.left+b.left-length)/2,top:(a.top+b.top)/2};
            // Independently adapted OSM Liberty casing-under-fill layer pattern.
            // Route coordinates remain the canonical local engine geometry.
            routeCasings.push(<View key={overlay.id+':casing:'+i} style={[styles.routeCasing,
              {left:middle.left,top:middle.top-4,width:length,transform:[{rotate:rotation}]}]} />);
            lineElements.push(<View key={overlay.id+':'+i} style={[styles.routeStroke,
              {left:middle.left,top:middle.top-2,width:length,transform:[{rotate:rotation}]}]} />);
            continue;
          }
          lineElements.push(
            <View key={`${overlay.id}:${i}`} style={[
              styles.routeLine,
              overlay.kind === 'trail' && styles.trailLine,
              overlay.kind === 'imported-route' && styles.importedRouteLine,
              {left: a.left, top: a.top, width: length,
                transform: [{rotate: `${Math.atan2(b.top - a.top, b.left - a.left) * 180 / Math.PI}deg`}]},
            ]} />,
          );
        }
      } else if (overlay.kind !== 'route' &&
        overlay.kind !== 'trail' && overlay.kind !== 'imported-route' && points[0]) {
        const xy = screenPixel(points[0], center, displayZoom, viewport);
        if (overlay.kind === 'waypoint' && (xy.left < -100 || xy.top < -100 ||
            xy.left > viewport.width + 100 || xy.top > viewport.height + 100)) return;
        overlayPoints.push(
          <View key={overlay.id} style={[styles.overlayAnchor, {left: xy.left, top: xy.top}]}>
            <View style={[styles.overlayPill, {transform: [{rotate: `${-camera.rotationDegrees}deg`}]}]}>
              <Text style={styles.overlayText}>
                {overlay.kind.toUpperCase()} · {overlay.label}
              </Text>
            </View>
          </View>,
        );
      }
    });
  }

  // Deliberately separate, opt-in field-test radio position layer.
  // This never enters the authorised convoy scene or membership/route model.
  // Explicit field-only camera actions remain separate.
  const fieldNodes: React.JSX.Element[] = [];
  if (center) {
    [...liveFields, ...(showFieldPositions ? fieldChannelPositions : [])].slice(0, 44).forEach(field => {
      const operationalField = liveFields.some(f => f.id === field.id);
      if (field.trust !== 'unverified-channel' ||
          !isValidMapCoordinate(field.coordinate) ||
          !Number.isFinite(field.receivedAtMs) ||
          field.receivedAtMs > (nowMs ?? clockMs) + 30_000) return;
      const px = screenPixel(field.coordinate, center, displayZoom, viewport);
      if (px.left < -75 || px.left > viewport.width + 75 ||
          px.top < -75 || px.top > viewport.height + 75) return;
      const age = Math.max(0, Math.floor(((nowMs ?? clockMs) - field.receivedAtMs) / 1000));
      const markerColor = {lime: '#a3e635', blue: '#60a5fa', orange: '#fb923c', purple: '#c084fc', teal: '#2dd4bf', grey: '#d1d5db'}[field.vehicleColor ?? 'grey'];
      fieldNodes.push(
        <TouchableOpacity accessibilityRole="button" disabled={!operationalField} onPress={() => {setSelectedFieldId(field.id); setOptionsOpen(true);}} key={'field:' + field.id} style={[
          styles.fieldAnchor, {left: px.left, top: px.top},
        ]}>
          <View style={[styles.fieldDot, operationalField && {backgroundColor: markerColor, opacity: field.freshness === 'recent' ? 1 : 0.55}]} />
          <View style={[
            styles.fieldLabel,
            {transform: [{rotate: String(-camera.rotationDegrees) + 'deg'}]},
          ]}>
            <Text numberOfLines={1} style={styles.fieldText}>
              {field.simulated ? 'SIMULATED RADIO' : 'UNVERIFIED RADIO'} · {field.label}
            </Text>
            <Text style={styles.fieldAge}>
              {statusLabel(age)} · {operationalField ? field.freshness === 'lost' ? 'LOST · LAST KNOWN' : field.freshness === 'stale' ? 'STALE · LAST KNOWN' : 'RECENT CLAIM' : 'NOT A CONVOY MEMBER'}
            </Text>
          </View>
        </TouchableOpacity>,
      );
    });
  }

  const frameFieldVehicles = () => {
    const points = [...liveFields.filter(f => f.freshness === 'recent').map(f => f.coordinate),
      ...(scene.self && !scene.self.lastKnown ? [scene.self.coordinate] : [])];
    const target = operationalBoundsForCoordinates(points)?.center;
    if (!target) return;
    setFieldFollowId(null); setFieldFrameCenter(target); setCameraMode('free');
    setZoom(fitConvoyZoom(points, target, viewport, builtIn?.manifest.minZoom ?? 0, maxDisplayZoom));
    setOptionsOpen(false);
  };
  const choosePack = (id: string | null) => {
    if (operationalControls?.settingsSaving) return;
    setFieldFollowId(null); setFieldFrameCenter(null);
    setRequestedPackId(id);
    operationalControls?.onMapPreference?.(id);
    const chosen = readyPacks.find(entry => entry.manifest.id === id);
    if (chosen) {
      setManualCenter(mapPackBoundsCenter(chosen.manifest));
      setCameraMode('free');
      setZoom(chosen === builtIn ? 3 : Math.min(chosen.manifest.maxZoom, 13));
    }
    if (microphone) setOptionsOpen(false);
  };
  const recenter = () => {
    setFieldFollowId(null); setFieldFrameCenter(null);
    if (!scene.self || scene.self.lastKnown) {
      setCameraNotice('No fresh GPS fix. Map position retained.');
      return;
    }
    setCameraNotice('');
    setManualCenter(null);
    setCameraMode('follow-self');
    if (displayZoom < 9) setZoom(Math.min(13, maxDisplayZoom));
  };
  const routeOverlay = overlays.find(overlay => overlay.kind === 'route' && overlay.id.startsWith('offline-route:'));
  const frameRoute = () => {
    if (!routeOverlay || !pack) return;
    const points = projectOfflinePolyline(routeOverlay.points,128);
    const fitted = fitRouteCamera(points,viewport,builtIn?.manifest.minZoom ?? pack.manifest.minZoom,
      Math.min(20,maxDisplayZoom),{top:56,right:64,bottom:Math.min(140,Math.floor(viewport.height/3)),left:32});
    if (!fitted) {setCameraNotice('Route cannot fit in the current map viewport.');return;}
    setFieldFollowId(null); setFieldFrameCenter(null);
    setManualCenter(fitted.center);setZoom(fitted.zoom);setCameraMode('free');
    // Explicit north-up framing, without changing the saved preference.
    setOrientation('north-up');setOptionsOpen(false);
  };
  const cameraControls = (
      <View style={styles.controls}>
        {operationalControls && operationalVectorAvailable() ? <>
          <MapButton label={vectorRequested ? 'USE OFFLINE RASTER' : 'USE HIGH COUNTRY VECTOR'} selected={vectorRequested}
            onPress={() => {
              if (vectorRequested) setVectorRequested(false);
              else {
                setShowFieldPositions(false);
                if (!vectorCoverage) {
                  setFieldFollowId(null);setFieldFrameCenter(null);setCameraMode('free');
                  setManualCenter({latitude:-37.053,longitude:146.088});setZoom(13);
                }
                setVectorRequested(true);
              }
              setOptionsOpen(false);
            }} />
          {vectorRequested ? <MapButton label={vectorNight ? 'VECTOR DAY' : 'VECTOR NIGHT'}
            onPress={() => {setVectorNight(value => !value);setOptionsOpen(false);}} /> : null}
        </> : null}
        <MapButton label="FOLLOW" selected={cameraMode === 'follow-self'} onPress={() => {
          setFieldFollowId(null); setFieldFrameCenter(null);
          // Preserve a manually chosen pack centre when live GPS is absent.
          if (scene.self && !scene.self.lastKnown) {
            setManualCenter(null);
            if (operationalControls && displayZoom < 9) setZoom(Math.min(13, maxDisplayZoom));
          }
          setCameraMode('follow-self');
        }} />
        {microphone ? <MapButton label="FREE BROWSING" selected={cameraMode === 'free'} onPress={() => {
          setFieldFollowId(null); setFieldFrameCenter(null);
          if (center) setManualCenter(center);
          setCameraMode('free');
        }} /> : null}
        {routeOverlay ? <MapButton label="FRAME ROUTE NORTH UP" onPress={frameRoute} /> : null}
        <MapButton label="CONVOY" selected={cameraMode === 'frame-convoy'} onPress={() => {setFieldFollowId(null); setFieldFrameCenter(null); setCameraMode('frame-convoy');}} />
        {pack ? (
          <MapButton label="VIEW PACK" onPress={() => {
            setFieldFollowId(null); setFieldFrameCenter(null);
            setManualCenter(mapPackBoundsCenter(pack.manifest));
            setCameraMode('free');
            setZoom(Math.max(pack.manifest.minZoom, Math.min(pack.manifest.maxZoom, 13)));
          }} />
        ) : null}
        <MapButton disabled={operationalControls?.settingsSaving} label={orientation === 'north-up' ? 'NORTH ↑' : 'HEADING ↑'}
          onPress={() => {
            const next = orientation === 'north-up' ? 'heading-up' : 'north-up';
            setOrientation(next);
            operationalControls?.onOrientationPreference?.(next);
          }} />
        <MapButton label="−" onPress={() => {
          if (cameraMode === 'frame-convoy' && center) {
            setManualCenter(center); setCameraMode('free');
          }
          setZoom(Math.max(builtIn?.manifest.minZoom ?? pack?.manifest.minZoom ?? 0, displayZoom - 1));
        }} />
        <MapButton label="+" onPress={() => {
          if (cameraMode === 'frame-convoy' && center) {
            setManualCenter(center); setCameraMode('free');
          }
          setZoom(Math.min(maxDisplayZoom, displayZoom + 1));
        }} />
        {missingTiles > 0 ? (
          <MapButton label="RETRY TILES" onPress={() => tileQueueRef.current?.retryVisible()} />
        ) : null}
        {fieldChannelPositions.length > 0 ? (
          <MapButton
            label={showFieldPositions ? 'RADIO DIAG ON' : 'RADIO DIAG OFF'}
            selected={showFieldPositions}
            onPress={() => setShowFieldPositions(value => !value)}
          />
        ) : null}
      </View>
  );
  return (
    <View testID={operationalControls ? 'convoy-operational-map' : undefined}
      style={operationalControls ? styles.operationalContainer : styles.container}>
      {!operationalControls ? (
        <>
          <View style={styles.topRow}>
            <Text style={styles.title}>Offline convoy map</Text>
            <Text style={styles.mapStatus}>{mapStatus}</Text>
          </View>
          {cameraControls}
        </>
      ) : null}
      <View testID="convoy-map-canvas"
        pointerEvents={settingsPage || applicationSettingsVisible ? 'none' : 'auto'}
        importantForAccessibility={settingsPage || applicationSettingsVisible ? 'no-hide-descendants' : 'auto'}
        style={[styles.canvas, operationalControls ? styles.operationalCanvas : {height}]}
        onLayout={onLayout} {...(useVector ? {} : panResponder.panHandlers)}>
        {center ? (
          <View style={[styles.mapPlane, {width: viewport.width, height: viewport.height,
            transform: [{rotate: `${camera.rotationDegrees}deg`}]}]}>
            {tiles.map(tile => uris[tile.key] ? (
              <Image
                key={tile.renderKey}
                testID={tileState[tile.key] === 'loaded' ? 'convoy-map-loaded-tile' : undefined}
                source={{uri: uris[tile.key]}}
                resizeMode="stretch"
                onLoad={() => setTileState(current => current[tile.key] === 'loaded'
                  ? current : {...current, [tile.key]: 'loaded'})}
                onError={() => setTileState(current => ({...current, [tile.key]: 'error'}))}
                style={[styles.tile, {left: tile.left, top: tile.top}]}
              />
            ) : null)}
            {routeCasings}{lineElements}
            {overlayPoints}
            {scene.points.map(renderPoint)}
            {fieldNodes}
          </View>
        ) : (
          <View style={styles.centerEmpty}>
            <Text style={styles.emptyTitle}>No position to center on</Text>
            <Text style={styles.emptyBody}>GPS is unavailable. A last-known fix or authorised convoy update will restore the view.</Text>
          </View>
        )}
        {useVector && vectorCamera && !showFieldPositions ? <OperationalVectorMap
          scene={vectorScene} camera={vectorCamera} night={vectorNight}
          interactionEnabled={!optionsOpen && !settingsPage && !applicationSettingsVisible}
          onFailure={() => {setVectorRequested(false);setCameraNotice('Verified vector unavailable · using offline raster');}}
          onPress={vectorPress}
          onCameraChanged={event => {
            if (!isValidMapCoordinate(event.camera.center) || !Number.isFinite(event.camera.zoom)) return;
            setFieldFollowId(null);setFieldFrameCenter(null);setCameraMode('free');
            setOrientation('north-up');setManualCenter(event.camera.center);
            setZoom(event.camera.zoom);
          }} /> : null}
        {optionsOpen && center && operationalControls?.onSaveWaypoint && !settingsPage ?
          <View pointerEvents="none" style={{position: 'absolute', left: '50%', top: '50%', width: 24, height: 24,
            marginLeft: -12, marginTop: -12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.border, borderRadius: 12}}>
            <Text style={styles.mapStatus}>+</Text>
          </View> : null}
        {!operationalControls ? <View pointerEvents="none" style={styles.bottomLegend}>
          <Text style={styles.legendText}>
            {loadedTiles}/{tileKeys.length} tiles loaded · {missingTiles} unavailable
          </Text>
        </View> : null}
      </View>

      {operationalControls ? (
        <>
          {microphone ? <View style={styles.topActions} pointerEvents="box-none" importantForAccessibility={settingsPage ? 'no-hide-descendants' : 'auto'}>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Convoy settings" testID="convoy-settings"
              style={styles.topAction} onPress={() => changeSettings('hub')}>
              <Text style={styles.floatingIcon}>⚙</Text>
            </TouchableOpacity>
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Recenter on GPS" testID="convoy-recenter"
              accessibilityHint="Follows your fresh GPS fix when available; does not start GPS."
              style={styles.topAction} onPress={recenter}>
              <Text style={styles.floatingIcon}>⌖</Text>
            </TouchableOpacity>
          </View> : null}
          {operationalControls.trackingSharing && !settingsPage ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Stop position sharing"
            accessibilityValue={followStatus ? {text: followStatus} : undefined}
            style={styles.trackingIndicator} onPress={operationalControls.trackingSharing.onStop}>
            <Text style={styles.fieldText}>{operationalControls.trackingSharing.label} · STOP</Text>
            {followStatus ? <Text style={styles.followStatus} numberOfLines={2}>{followStatus}</Text> : null}
          </TouchableOpacity> : null}
          {!!cameraNotice && microphone ? <View pointerEvents="none" style={styles.cameraNotice}><Text style={styles.mapStatus}>{cameraNotice}</Text></View> : null}
          {mapStatus !== 'OFFLINE BASEMAP READY' || (builtIn && displayZoom > builtIn.manifest.maxZoom) ? (
            <View pointerEvents="none" style={[styles.operationalStatus, microphone && styles.statusWithActions]}>
              <Text style={styles.mapStatus}>{mapStatus}{builtIn && displayZoom > builtIn.manifest.maxZoom ? ' · Overview enlarged where detail unavailable' : ''}</Text>
            </View>
          ) : null}
          {pack?.manifest.attribution ? (
            <View pointerEvents="none" style={styles.operationalAttribution}>
              <Text style={styles.attribution}>{builtIn && readyPacks.length > 1 ? [...new Set(readyPacks.map(entry => entry.manifest.attribution).filter(Boolean))].join(' · ') : pack.manifest.attribution}</Text>
            </View>
          ) : null}
          {!optionsOpen && !settingsPage && !microphone?.active && operationalControls.incomingMessageOverlay ? (
            <View style={styles.incomingMessageOverlay} pointerEvents="box-none">{operationalControls.incomingMessageOverlay}</View>
          ) : null}
          {optionsOpen && !settingsPage ? (
            <ScrollView testID="convoy-map-options" style={styles.operationalOptions}
              contentContainerStyle={styles.operationalOptionsContent} keyboardShouldPersistTaps="handled">
              {operationalControls.onSelectDestination ? <MapButton label="SELECT MAP CENTRE AS DESTINATION" disabled={!center} onPress={() => {
                if (center) {setOptionsOpen(false); operationalControls.onSelectDestination?.(center);}
              }} /> : null}
              {operationalControls.onSaveWaypoint ? <>
                <MapButton label="SAVE MAP CENTRE AS WAYPOINT" disabled={!center || !operationalControls.waypointSavingEnabled}
                  onPress={() => {
                    if (center && operationalControls.waypointSavingEnabled) {
                      setOptionsOpen(false);
                      operationalControls.onSaveWaypoint?.(center);
                    }
                  }} />
                <MapButton label="WAYPOINTS & NAVIGATION" onPress={() => changeSettings('navigation')} />
              </> : null}
              {microphone ? <Text style={styles.settingsDetail}>{mapSelectionLabel} · {pack?.manifest.name ?? 'No verified map'}{pack ? ' · z' + pack.manifest.minZoom + '–' + pack.manifest.maxZoom : ''}</Text> : null}
              {operationalControls.informationalQuickMessages ? <MapOptionsSection label="Quick Radio messages">
                {operationalControls.informationalQuickMessages}
              </MapOptionsSection> : null}
              {operationalControls.verifiedOverviewPanel ? <MapOptionsSection label="Authenticated operational status">
                {operationalControls.verifiedOverviewPanel}
              </MapOptionsSection> : null}
              {cameraControls}
              {liveFields.length ? <>
                <Text style={styles.warning}>UNVERIFIED VEHICLE CLAIMS · not authenticated members</Text>
                <MapButton label="FRAME RECENT CHANNEL VEHICLES" onPress={frameFieldVehicles} />
                {liveFields.map(field => <MapButton key={field.id} label={field.label + ' · ' + (field.freshness ?? 'unknown').toUpperCase()}
                  selected={selectedFieldId === field.id} onPress={() => setSelectedFieldId(field.id)} />)}
                {selectedField ? <>
                  <Text style={styles.settingsDetail}>{selectedField.label} · {statusLabel(Math.max(0, Math.floor(((nowMs ?? clockMs) - selectedField.receivedAtMs) / 1000)))}
                    {' · '}{selectedField.accuracyMeters == null ? 'accuracy unknown' : 'claimed ±' + selectedField.accuracyMeters + ' m'}
                    {' · '}{selectedField.speedKmh == null ? 'speed unknown' : selectedField.speedKmh + ' km/h'}
                    {' · '}{selectedField.headingDegrees == null ? 'heading unknown' : compassDirection(selectedField.headingDegrees)}
                    {' · '}{scene.self && !scene.self.lastKnown ? formatDistance(distanceMeters(scene.self.coordinate, selectedField.coordinate)) + ' straight-line' : 'own GPS unavailable'}
                  </Text>
                  <MapButton label="FOLLOW UNVERIFIED VEHICLE" disabled={selectedField.freshness !== 'recent'} onPress={() => {
                    setFieldFrameCenter(null); setFieldFollowId(selectedField.id); setCameraMode('free'); setOptionsOpen(false);
                  }} />
                </> : null}
              </> : null}
              {packCatalog.length > 0 ? (
                <View style={styles.controls}>
                  {(microphone ? readyPacks : packCatalog).map(entry => (
                    <MapButton key={entry.manifest.id}
                      label={entry.manifest.name}
                      selected={requestedPackId === entry.manifest.id} disabled={operationalControls.settingsSaving}
                      onPress={() => choosePack(entry.manifest.id)} />
                  ))}
                  <MapButton label="AUTO" selected={requestedPackId === null} disabled={operationalControls.settingsSaving}
                    onPress={() => choosePack(null)} />
                </View>
              ) : null}
              {microphone ? <MapButton label="MANAGE OFFLINE MAP PACKS" onPress={() => changeSettings('offline')} /> :
                operationalControls.onManageMapPacks ? <MapButton label="MANAGE OFFLINE MAP PACKS" onPress={operationalControls.onManageMapPacks} /> : null}
              <Text style={styles.summaryText}>
                {activeConvoyId === null ? (liveFields.length ? 'NO AUTHENTICATED CONVOY · UNVERIFIED CHANNEL VEHICLES SHOWN SEPARATELY' : 'NO ACTIVE CONVOY · OWN POSITION ONLY') :
                  `${scene.memberCount} AUTHORISED MEMBERS · ${scene.missingMembers.length} WITHOUT POSITION`}
              </Text>
              {activeConvoyId !== null ? <>
                <Text style={styles.settingsLabel}>Authorised member positions</Text>
                {scene.points.filter(point => point.kind === 'member').map(point =>
                  <Text key={point.id} style={styles.settingsDetail}>{point.label} · {point.freshness === 'lost' ? 'Position updates lost' : point.freshness === 'stale' ? 'Stale position' : point.freshness === 'recent' ? 'Recent position' : 'Live position'} · {point.ageSeconds}s ago</Text>)}
                {scene.missingMembers.map(member => <Text key={member.id} style={styles.settingsDetail}>{member.label} · No position available</Text>)}
                {scene.memberCount === 0 ? <Text style={styles.settingsDetail}>No authorised position projection available. Separation and contact status unknown.</Text> : null}
                <Text style={styles.settingsDetail}>Position freshness is not proof of radio reachability or rescue availability.</Text>
              </> : null}
              {showFieldPositions ? (
                <Text style={styles.warning}>Radio diagnostic observations are not authorised convoy members.</Text>
              ) : null}
            </ScrollView>
          ) : null}
          <View testID="convoy-floating-controls" pointerEvents={settingsPage || applicationSettingsVisible ? 'none' : 'box-none'} style={styles.floatingControls} importantForAccessibility={settingsPage || applicationSettingsVisible ? 'no-hide-descendants' : 'auto'}>
            <TouchableOpacity testID="convoy-control-left" accessibilityRole="button"
              accessibilityLabel="Map options" accessibilityState={{expanded: optionsOpen}}
              style={styles.floatingSideButton} onPress={() => {if (microphone?.active) microphone.onCancel(); setOptionsOpen(value => !value);}}>
              <Text style={styles.floatingIcon}>{optionsOpen ? '×' : '☷'}</Text>
            </TouchableOpacity>
            <TouchableOpacity testID="convoy-control-microphone" accessibilityRole="button"
              accessibilityLabel={microphone || operationalControls.integratedMicrophone ? 'Convoy microphone' : 'Open Radio for dictation'}
              accessibilityHint={microphone ? (microphone.active ? 'Tap again to finish listening early.' : 'Tap to dictate and automatically submit final recognised speech to the selected Radio conversation.') : operationalControls.integratedMicrophone ? 'Microphone unavailable.' : 'Opens the existing Radio messenger. Does not start recording.'}
              accessibilityState={microphone ? {selected: microphone.phase === 'listening', disabled: microphone.phase === 'submitting'} : undefined}
              disabled={microphone?.phase === 'submitting' || (!!operationalControls.integratedMicrophone && !microphone)}
              style={[styles.floatingMicButton, microphone?.phase === 'listening' && styles.micListening]}
              onPress={() => {
                if (microphone?.needsDestination) changeSettings('radio');
                else if (microphone) {setOptionsOpen(false); microphone.onPress();}
                else if (!operationalControls.integratedMicrophone) operationalControls.onOpenRadio?.();
              }}>
              <View pointerEvents="none" style={styles.micGlyph}>
                <View style={styles.micCapsule} />
                <View style={styles.micCradle} />
                <View style={styles.micStem} />
              </View>
            </TouchableOpacity>
            <TouchableOpacity testID="convoy-control-right" accessibilityRole="button"
              accessibilityLabel="Convoy options" style={styles.floatingSideButton}
              onPress={() => {if (microphone?.active) microphone.onCancel(); operationalControls.onOpenConvoy();}}>
              <Text style={styles.floatingIcon}>◈</Text>
            </TouchableOpacity>
          </View>
          {microphone && !optionsOpen && !settingsPage ? (
            <View style={styles.micCaption} pointerEvents="box-none">
              {!!operationalControls.navigationSummary && !microphone.active && <Text style={styles.micDestination}>{operationalControls.navigationSummary}</Text>}
              <Text style={styles.micDestination} numberOfLines={2} accessibilityLabel={'Microphone destination: ' + microphone.label}>{microphone.label}</Text>
              {microphone.phase === 'listening' ? <View style={styles.micMeter} accessibilityLabel={microphone.level === null ? 'Audio level unavailable' : 'Live microphone activity'}>
                {[0.35, 0.6, 0.85, 1, 0.85, 0.6, 0.35].map((weight, i) => <View key={i} style={[styles.micBar, {height: 4 + 16 * weight * (microphone.level ?? 0)}]} />)}
              </View> : null}
              {!!microphone.detail && <Text style={styles.micDetail} accessibilityLiveRegion="polite">{microphone.detail}</Text>}
              {microphone.active && microphone.phase !== 'submitting' ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Cancel Convoy dictation" onPress={microphone.onCancel} style={styles.micCancel}>
                <Text style={styles.settingsLabel}>× Cancel</Text>
              </TouchableOpacity> : null}
            </View>
          ) : null}
          {settingsPage && microphone ? (
            <View style={styles.settingsSurface} testID="convoy-settings-panel" accessibilityViewIsModal>
              <View style={styles.settingsHeader}>
                <TouchableOpacity accessibilityRole="button" accessibilityLabel={settingsPage === 'hub' ? 'Close Convoy settings' : 'Back to Convoy settings'}
                  onPress={() => changeSettings(settingsPage === 'hub' ? null : 'hub')} style={styles.settingsBack}>
                  <Text style={styles.settingsLabel}>{settingsPage === 'hub' ? '× Close' : '‹ Back'}</Text>
                </TouchableOpacity>
                <Text style={styles.settingsTitle}>{settingsPage === 'hub' ? 'Convoy settings' : ({
                  display: 'Map & display', offline: 'Offline maps', radio: 'Radio & microphone',
                  gps: 'GPS & tracking', convoy: 'Convoy management', speech: 'Voice & audio', navigation: 'Waypoints & navigation',
                } as const)[settingsPage]}</Text>
              </View>
              <ScrollView key={settingsPage} testID="convoy-settings-scroll" style={styles.settingsScroll} contentContainerStyle={styles.settingsBody} keyboardShouldPersistTaps={settingsPage === 'navigation' ? 'always' : 'handled'}>
                {settingsPage === 'hub' ? ([
                  ['speech', 'Voice & audio', 'Auto-read, local voices and dictation'],
                  ['display', 'Map & display', mapSelectionLabel + ' · ' + orientation],
                  ['offline', 'Offline maps', readyPacks.length + ' verified local maps'],
                  ['radio', 'Radio & microphone', microphone.label],
                  ['gps', 'GPS & tracking', scene.self && !scene.self.lastKnown ? 'Fresh position available' : 'No fresh GPS fix'],
                  ['convoy', 'Convoy management', activeConvoyId ? 'Active convoy selected' : 'No active convoy'],
                  ...(operationalControls.onSaveWaypoint ? [['navigation', 'Waypoints & navigation', 'Saved destinations · direct guidance'] as const] : []),
                ] as const).map(([page, label, detail]) => <TouchableOpacity key={page} accessibilityRole="button" accessibilityLabel={label}
                  style={styles.settingsRow} onPress={() => changeSettings(page)}>
                  <Text style={styles.settingsLabel}>{label} ›</Text><Text style={styles.settingsDetail}>{detail}</Text>
                </TouchableOpacity>) : null}
                {settingsPage === 'hub' && operationalControls.onOpenApplicationSettings ? <MapButton label="APPLICATION SETTINGS" onPress={() => {changeSettings(null); operationalControls.onOpenApplicationSettings?.();}} /> : null}
                {settingsPage === 'display' ? <>
                  <Text style={styles.settingsLabel}>Active map: {pack?.manifest.name ?? 'No verified map'}</Text><Text style={styles.settingsDetail}>Selection: {mapSelectionLabel} · Orientation: {orientation === 'north-up' ? 'North up' : 'Heading up'}. Choose automatic regional coverage or an installed map. Heading-up uses a valid fresh heading only.</Text>
                  {cameraControls}
                  <MapButton label="AUTO" selected={requestedPackId === null} disabled={operationalControls.settingsSaving} onPress={() => choosePack(null)} />
                  {readyPacks.map(entry => <MapButton key={entry.manifest.id} label={entry.manifest.name} selected={requestedPackId === entry.manifest.id} disabled={operationalControls.settingsSaving}
                    onPress={() => choosePack(entry.manifest.id)} />)}
                  <MapButton label="RECENTER ON GPS" onPress={recenter} />
                  {!!cameraNotice && <Text style={styles.settingsDetail}>{cameraNotice}</Text>}
                  <MapButton label="RETURN TO MAP" onPress={() => changeSettings(null)} />
                </> : null}
                {settingsPage === 'convoy' ? <MapButton label="OPEN CONVOY SELECTION" onPress={operationalControls.onOpenConvoy} /> : null}
                {operationalControls.settingsPanels?.[settingsPage]}
                {settingsPage === 'radio' ? <MapButton label="SPEECH-TO-TEXT SETUP" onPress={() => changeSettings('speech')} /> : null}
              </ScrollView>
            </View>
          ) : null}
        </>
      ) : (
      <>
      {pack?.manifest.attribution ? (
        <Text style={styles.attribution}>{pack.manifest.attribution}</Text>
      ) : null}
      {pack && center && !coordinateInManifest(center, pack.manifest) ? (
        <Text style={styles.warning}>Outside verified pack bounds. No remote imagery will be fetched. Select another verified region or VIEW PACK.</Text>
      ) : null}
      {!pack ? (
        <Text style={styles.warning}>Download and verify a real map pack before driving offline. Demo coverage is not a basemap.</Text>
      ) : !hasReader ? (
        <Text style={styles.warning}>The map archive is verified, but this Android build has no PMTiles/MBTiles tile-reader bridge. Positions are shown without an offline basemap.</Text>
      ) : null}

      {packCatalog.length > 0 ? (
        <View style={styles.packChoices}>
          <Text style={styles.packHeading}>LOCAL MAP PACK</Text>
          {packCatalog.map(entry => {
            const ready = selectRenderableMapPack([entry], entry.manifest.id) !== null;
            return (
              <MapButton key={entry.manifest.id}
                label={`${entry.manifest.name} · ${ready ? 'VERIFIED' : entry.installState.toUpperCase()}`}
                selected={pack?.manifest.id === entry.manifest.id}
                onPress={() => setRequestedPackId(entry.manifest.id)} />
            );
          })}
          <MapButton label="AUTO" selected={requestedPackId === null}
            onPress={() => setRequestedPackId(null)} />
        </View>
      ) : null}

      {showFieldPositions ? (
        <Text style={styles.warning}>
          RADIO DIAGNOSTIC OVERLAY · These positions are unverified field-test
          observations, not authorised convoy membership or safe guidance.
        </Text>
      ) : null}
      {scene.self?.accuracyMeters != null ? (
        <Text style={scene.self.accuracyMeters > 100 ? styles.warning : styles.summaryText}>
          GPS horizontal accuracy approximately ±{Math.round(scene.self.accuracyMeters)} m
          {scene.self.lastKnown ? ' · LAST KNOWN, NOT LIVE' : ''}
        </Text>
      ) : null}
      <View style={styles.summaryRow}>
        <Text style={styles.summaryText}>
          {activeConvoyId === null ? 'NO ACTIVE CONVOY · OWN POSITION ONLY' :
            `${scene.memberCount} AUTHORISED MEMBERS · ${scene.missingMembers.length} WITHOUT POSITION`}
        </Text>
        <Text style={styles.summaryText}>
          {scene.self?.lastKnown ? 'YOUR GPS · LAST KNOWN' : scene.self ? 'YOUR GPS · FIX RETAINED' : 'YOUR GPS · UNAVAILABLE'}
        </Text>
      </View>
      {scene.missingMembers.length > 0 ? (
        <Text style={styles.missingText}>
          Position unavailable: {scene.missingMembers.map(member => member.label).join(', ')}
        </Text>
      ) : null}
      </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  trackingIndicator: {position: 'absolute', top: 64, left: 8, maxWidth: '72%', backgroundColor: '#432d08', borderRadius: 8, padding: 10, zIndex: 5},
  followStatus: {color: colors.warning, fontWeight: '700', fontSize: 12, marginTop: 3},
  operationalContainer: {flex: 1, backgroundColor: '#101D23', position: 'relative'},
  incomingMessageOverlay: {position: 'absolute', top: 116, left: 8, right: 8, maxHeight: '36%'},
  topActions: {position: 'absolute', top: 8, right: 8, gap: 8},
  topAction: {width: 48, height: 48, borderRadius: 24, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, justifyContent: 'center', alignItems: 'center'},
  cameraNotice: {position: 'absolute', top: 42, left: 8, right: 66, padding: 6, backgroundColor: colors.surface, borderRadius: 6},
  micListening: {backgroundColor: '#26734b', borderColor: '#aaffb7'},
  micCaption: {position: 'absolute', zIndex: 9, bottom: 104, left: '12%', right: '12%', alignItems: 'center', gap: 3},
  micDestination: {color: colors.textPrimary, backgroundColor: colors.surface, borderRadius: 7, fontSize: 12, fontWeight: '700', textAlign: 'center', paddingHorizontal: 8, paddingVertical: 4},
  micDetail: {color: colors.textPrimary, backgroundColor: colors.surface, borderRadius: 7, fontSize: 12, textAlign: 'center', padding: 6},
  micMeter: {height: 22, flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.surface, borderRadius: 6, paddingHorizontal: 8},
  micBar: {width: 4, borderRadius: 2, backgroundColor: colors.accent},
  micCancel: {minHeight: 48, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 10, backgroundColor: colors.surface},
  settingsSurface: {position: 'absolute', zIndex: 20, top: 6, left: 6, right: 6, bottom: 6, backgroundColor: colors.surface, borderRadius: 14, borderWidth: 1, borderColor: colors.border, elevation: 12},
  settingsHeader: {flexDirection: 'row', alignItems: 'center', gap: 12, padding: 8, borderBottomWidth: 1, borderColor: colors.border},
  settingsBack: {minHeight: 48, justifyContent: 'center', paddingHorizontal: 8},
  settingsTitle: {color: colors.textPrimary, flex: 1, fontSize: 19, fontWeight: '800'},
  settingsScroll: {flex: 1},
  settingsBody: {padding: 12, gap: 12},
  settingsRow: {borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: 14, minHeight: 64, gap: 4},
  settingsLabel: {color: colors.textPrimary, fontSize: 15, fontWeight: '700'},
  settingsDetail: {color: colors.textSecondary, fontSize: 13},
  operationalCanvas: {flex: 1, borderRadius: 0, borderWidth: 0},
  operationalStatus: {position: 'absolute', top: 8, alignSelf: 'center', maxWidth: '92%',
    paddingVertical: 5, paddingHorizontal: 8, backgroundColor: 'rgba(16,29,35,0.88)', borderRadius: 6},
  statusWithActions: {left: 8, right: 66, alignSelf: 'auto', maxWidth: undefined},
  operationalAttribution: {position: 'absolute', bottom: 2, left: 5, right: 5,
    alignItems: 'flex-start'},
  operationalOptions: {position: 'absolute', bottom: 148, alignSelf: 'center',
    width: '92%', maxWidth: 420, maxHeight: '55%', backgroundColor: colors.surface,
    borderRadius: 14, borderWidth: 1, borderColor: colors.border},
  operationalOptionsContent: {padding: 10, gap: 6},
  optionsSection: {borderWidth: 1, borderColor: colors.border, borderRadius: 9},
  optionsSectionButton: {minHeight: 48, paddingHorizontal: 10, paddingVertical: 9, flexDirection: 'row', alignItems: 'center', gap: 10},
  optionsSectionLabel: {flex: 1, color: colors.textPrimary, fontSize: 14, fontWeight: '700'},
  optionsSectionBody: {padding: 10, paddingTop: 0},
  floatingControls: {position: 'absolute', zIndex: 10, bottom: 30, left: 0, right: 0,
    flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 16},
  floatingSideButton: {width: 56, height: 56, borderRadius: 28,
    backgroundColor: 'rgba(16,29,35,0.94)', borderWidth: 1, borderColor: colors.border,
    justifyContent: 'center', alignItems: 'center', elevation: 4},
  floatingMicButton: {width: 68, height: 68, borderRadius: 34,
    backgroundColor: 'rgba(16,29,35,0.97)', borderWidth: 2, borderColor: colors.accent,
    justifyContent: 'center', alignItems: 'center', elevation: 5},
  floatingIcon: {fontSize: 26, fontWeight: '700', color: colors.textPrimary},
  micGlyph: {width: 28, height: 34, alignItems: 'center'},
  micCapsule: {position: 'absolute', top: 0, width: 12, height: 21, borderRadius: 6,
    backgroundColor: colors.textPrimary},
  micCradle: {position: 'absolute', top: 10, width: 22, height: 18,
    borderWidth: 2, borderTopWidth: 0, borderBottomLeftRadius: 11,
    borderBottomRightRadius: 11, borderColor: colors.textPrimary},
  micStem: {position: 'absolute', bottom: 0, height: 7, width: 2, backgroundColor: colors.textPrimary},
  container: {backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 16, padding: 12, marginBottom: 14},
  topRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap'},
  title: {color: colors.textPrimary, fontSize: 17, fontWeight: '900'},
  mapStatus: {color: colors.warning, fontSize: 9, fontWeight: '900', letterSpacing: 0.4},
  controls: {flexDirection: 'row', flexWrap: 'wrap', gap: 5, marginVertical: 10},
  button: {borderWidth: 1, borderColor: colors.border,
    backgroundColor: colors.surfaceSoft, paddingHorizontal: 10,
    paddingVertical: 9, minHeight: 48, justifyContent: 'center', borderRadius: 9},
  selectedButton: {backgroundColor: colors.accent, borderColor: colors.accent},
  buttonText: {color: colors.textSecondary, fontSize: 12, fontWeight: '900'},
  selectedText: {color: colors.background},
  canvas: {position: 'relative', overflow: 'hidden', borderRadius: 10, backgroundColor: '#101D23', borderColor: colors.border, borderWidth: 1},
  mapPlane: {position: 'absolute', left: 0, top: 0},
  tile: {width: CONVOY_MAP_TILE_PIXELS, height: CONVOY_MAP_TILE_PIXELS, position: 'absolute'},
  markerAnchor: {position: 'absolute', alignItems: 'center', justifyContent: 'flex-start', width: 0, height: 0},
  marker: {width: 24, height: 24, borderRadius: 12, borderWidth: 2, alignItems: 'center', justifyContent: 'center', position: 'absolute', top: -12, left: -12},
  selfMarker: {backgroundColor: colors.accent, borderColor: '#07130A'},
  memberMarker: {backgroundColor: '#44A7CF', borderColor: colors.textPrimary},
  lastKnownMarker: {backgroundColor: colors.warning, borderStyle: 'dashed'},
  lostMarker: {backgroundColor: colors.textMuted, borderColor: colors.warning},
  heading: {color: colors.background, fontSize: 12, fontWeight: '900'},
  markerLabel: {position: 'absolute', top: 14, left: -55, width: 110, alignItems: 'center', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 6, paddingHorizontal: 4, paddingVertical: 3},
  markerName: {color: colors.textPrimary, fontSize: 10, fontWeight: '800'},
  markerAge: {color: colors.success, fontSize: 8},
  markerAgeStale: {color: colors.warning, fontSize: 8, fontWeight: '800'},
  centerEmpty: {flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24},
  emptyTitle: {color: colors.textPrimary, fontSize: 15, fontWeight: '800'},
  emptyBody: {color: colors.textSecondary, fontSize: 11, textAlign: 'center', lineHeight: 17, marginTop: 8},
  bottomLegend: {position: 'absolute', bottom: 5, right: 6, backgroundColor: colors.surface, borderRadius: 6, paddingHorizontal: 7, paddingVertical: 4},
  legendText: {color: colors.textSecondary, fontSize: 9},
  routeLine: {height: 3, backgroundColor: colors.accent, position: 'absolute'},
  routeCasing: {height: 8, backgroundColor: '#132B39', borderRadius: 4, position: 'absolute'},
  routeStroke: {height: 4, backgroundColor: colors.accent, borderRadius: 2, position: 'absolute'},
  trailLine: {height: 2, backgroundColor: '#64D6C0'},
  importedRouteLine: {height: 2, backgroundColor: '#D5A8FF'},
  accuracyRing: {position: 'absolute', borderWidth: 1, borderColor: '#70CBFF',
    backgroundColor: 'rgba(112,203,255,0.10)'},
  fieldAnchor: {position: 'absolute', width: 0, height: 0},
  fieldDot: {position: 'absolute', width: 14, height: 14,
    borderWidth: 2, borderColor: colors.warning, borderRadius: 3,
    left: -7, top: -7, transform: [{rotate: '45deg'}]},
  fieldLabel: {position: 'absolute', top: 10, left: -75, width: 150,
    padding: 4, backgroundColor: colors.surfaceSoft, borderWidth: 1,
    borderStyle: 'dashed', borderColor: colors.warning, borderRadius: 6},
  fieldText: {color: colors.warning, fontWeight: '900', fontSize: 8},
  fieldAge: {color: colors.textSecondary, fontSize: 7, marginTop: 2},
  overlayAnchor: {position: 'absolute', width: 0, height: 0},
  overlayPill: {position: 'absolute', top: -10, left: -45, width: 90, backgroundColor: colors.warning, borderRadius: 7, padding: 3},
  overlayText: {color: colors.background, fontSize: 8, fontWeight: '900', textAlign: 'center'},
  warning: {color: colors.warning, fontSize: 11, lineHeight: 16, marginTop: 9},
  attribution: {color: colors.textSecondary, fontSize: 9, marginTop: 4},
  packChoices: {flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginTop: 12},
  packHeading: {color: colors.textMuted, fontSize: 9, fontWeight: '900'},
  summaryRow: {marginTop: 10, gap: 4},
  summaryText: {color: colors.textSecondary, fontSize: 9, fontWeight: '800'},
  missingText: {color: colors.warning, marginTop: 6, fontSize: 10},
});
