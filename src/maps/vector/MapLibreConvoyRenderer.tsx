import React, {useEffect, useImperativeHandle, useMemo, useRef} from 'react';
import {PixelRatio, View} from 'react-native';
import {Map as NativeMap, Camera, GeoJSONSource, Layer} from '@maplibre/maplibre-react-native';
import type {CameraRef, MapRef, PressEvent, ViewStateChangeEvent} from '@maplibre/maplibre-react-native';
import type {Feature} from 'geojson';
import type {
  RendererCamera, RendererEvents, RendererFeatureHit, RendererHandle,
  RendererPadding, RendererScene, ScreenPoint, VerifiedRenderPackage,
} from './rendererContract';
import {bearing, canonicalZoom, coordinate, lngLat, nativeCamera, nativeZoom, overlayFeatures, recordNativeEvidenceFrame, isCurrentOperationalFeature} from './rendererModel';

const capabilities = {rotation: true, pitch: false, featureQueries: true, vectorLabels: true};
// Selection is geographic geometry, not displaced symbol-label collision boxes.
// A marker moved away from an old coordinate must not be selected via its text.
const operationalLayers = ['bm-lines', 'bm-points'];
const layerProfiles = {
  tippecanoe: {roads:['roads'], labels:['road-label','place-label'],
    sprites:['place-sprite'], roadHits:['roads','road-label'], placeHits:['place-label','place-sprite']},
  openmaptiles: {roads:['roads','major-roads','tracks'],labels:['places','road-names','poi-names'],
    sprites:['camp-icons'],roadHits:['roads','major-roads','tracks','road-names'],placeHits:['places','camp-icons','poi-names']},
};

export interface VectorEvidence {
  roads: number;
  labels: number;
  spriteFeatures: number;
  projectionErrorPx: number;
  elapsedMs: number;
  vehicles: number;
  routes: number;
}
// Native qualification snapshots are read on the SDK UI thread after an
// observed full frame, never assembled from multiple asynchronous JS queries.
export interface NativeFrameEvidence extends Omit<VectorEvidence, 'elapsedMs'> {
  instance: number;
  styleEpoch: number;
  frame: number;
  center: RendererCamera['center'];
  nativeZoom: number;
}
interface QualificationProof {
  sample(): Promise<NativeFrameEvidence|null>;
  accept(evidence: NativeFrameEvidence): boolean;
}
interface ProofEpoch {
  cancelled: boolean;
  qualification?: QualificationProof;
}
interface Props {
  generation: number;
  scene: RendererScene;
  camera: RendererCamera;
  padding: RendererPadding;
  pack: VerifiedRenderPackage;
  night: boolean;
  interactionEnabled: boolean;
  events: RendererEvents;
  onEvidence(evidence: VectorEvidence): void;
  // Optional caller-specific readiness proof. Ordinary browsing must not require
  // POIs or operational overlays in every viewport.
  qualification?: QualificationProof;
  handle: React.Ref<RendererHandle>;
}

export function MapLibreConvoyRenderer(props: Props): React.JSX.Element {
  const map = useRef<MapRef>(null);
  const cam = useRef<CameraRef>(null);
  const intent = useRef(props.camera);
  // V11 Android reports DEVELOPER_ANIMATION as userInteraction. Explicitly
  // track commands, and allow a real subsequent touch to interrupt them.
  const commandPending = useRef(true);
  const live = useRef(props);
  live.current = props;
  const mounted = useRef(false);
  const nativeReady = useRef(false);
  const sequence = useRef(0);
  const checking = useRef(false);
  const proved = useRef(false);
  const timedOut = useRef(false);
  const proofEpoch = useRef<ProofEpoch|null>(null);
  const evidenceFrames = useRef({instance:0, styleEpoch:0, lastFrame:0, consecutive:0});
  const start = useRef(Date.now());
  const generation = props.generation;
  const data = useMemo(() => overlayFeatures(props.scene), [props.scene]);
  const style = props.night ? props.pack.nightStyle : props.pack.dayStyle;
  const profile = layerProfiles[props.pack.layerProfile];
  function health(phase: 'initialising' | 'ready' | 'failed', errorCode?: string) {
    if (active()) live.current.events.onHealthChanged({
      generation, kind: 'vector', phase, packId: props.pack.packId,
      capabilities, errorCode,
    });
  }
  useEffect(() => {
    mounted.current = true;
    proved.current = false;
    timedOut.current = false;
    const epoch: ProofEpoch = {cancelled:false, qualification:live.current.qualification};
    proofEpoch.current = epoch;
    evidenceFrames.current = {instance:0, styleEpoch:0, lastFrame:0, consecutive:0};
    checking.current = false;
    start.current = Date.now();
    health('initialising');
    const retry = setInterval(()=>{if(!epoch.cancelled&&nativeReady.current)void proveRendering();},500);
    const timeout = setTimeout(() => {
      if (!epoch.cancelled && !proved.current) {
        timedOut.current = true;
        health('failed', 'meaningful-render-timeout');
      }
    }, 30000);
    return () => {
      // Invalidate exactly this effect's work, including unsettled native calls.
      epoch.cancelled=true;
      mounted.current = false; nativeReady.current=false;
      clearTimeout(timeout); clearInterval(retry);
    };
    // Each renderer instance is mounted for exactly one generation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [generation, style]);

  function active() {
    const p=live.current;
    return mounted.current && proofEpoch.current?.cancelled===false && p.generation===generation &&
      p.pack.handleId===props.pack.handleId && (p.night?p.pack.nightStyle:p.pack.dayStyle)===style;
  }
  async function query(point: ScreenPoint): Promise<RendererFeatureHit[]> {
    const m = map.current;
    if (!m || !active() || !nativeReady.current) return [];
    const epoch=proofEpoch.current;
    const revision=live.current.scene.revision;
    const currentQuery=()=>active() && proofEpoch.current===epoch && map.current===m &&
      live.current.scene.revision===revision;
    const p: [number, number] = [point.x, point.y];
    const c = coordinate(await m.unproject(p));
    if(!currentQuery()) return [];
    const [ops, roads, places] = await Promise.all([
      m.queryRenderedFeatures(p, {layers: operationalLayers}),
      m.queryRenderedFeatures(p, {layers: profile.roadHits}),
      m.queryRenderedFeatures(p, {layers: profile.placeHits}),
    ]);
    if (!currentQuery()) return [];
    const result: RendererFeatureHit[] = [];
    const seen = new Set<string>();
    const append = (f: Feature, fallback: RendererFeatureHit['kind']) => {
      const a = f.properties ?? {};
      const kind = fallback;
      const id = String(a.featureId ?? a.osm_id ?? f.id ?? a.name ?? '');
      if (!id || seen.has(kind + ':' + id)) return;
      seen.add(kind + ':' + id);
      result.push({kind, featureId: id, coordinate: c,
        label: typeof a.label === 'string' ? a.label :
          typeof a.name === 'string' ? a.name : null});
    };
    for (const f of ops) {
      if(!isCurrentOperationalFeature(f,revision))continue;
      const k = f.properties?.kind;
      if (k === 'self' || k === 'authorised-vehicle' || k === 'field-vehicle' ||
          k === 'diagnostic-vehicle' || k === 'route' || k === 'waypoint') append(f, k);
    }
    roads.forEach(f => append(f, 'mapped-road'));
    places.forEach(f => append(f, 'mapped-place'));
    return result;
  }
  useImperativeHandle(props.handle, () => ({
    setCamera(c, animated) {
      intent.current=c;
      commandPending.current=true;
      if (active() && nativeReady.current) cam.current?.setStop({...nativeCamera(c), duration: animated ? 400 : 0})
        .catch(() => health('failed', 'camera-command'));
    },
    fitBounds(b, padding) {
      intent.current={...intent.current,mode:'frame-convoy'};
      commandPending.current=true;
      if (active() && nativeReady.current) cam.current?.fitBounds([b.west,b.south,b.east,b.north], {padding,duration:400});
    },
    async project(c) {
      if(!active() || !nativeReady.current)return null;
      const result = await map.current?.project(lngLat(c));
      return result && active() ? {x:result[0],y:result[1]} : null;
    },
    async unproject(p) {
      if(!active() || !nativeReady.current)return null;
      const result = await map.current?.unproject([p.x,p.y]);
      return result && active() ? coordinate(result) : null;
    },
    queryFeatures: query,
  }));

  async function proveRendering() {
    const m = map.current;
    if (!m || !active() || !nativeReady.current || proved.current || checking.current || timedOut.current) return;
    const epoch = proofEpoch.current;
    if (!epoch || epoch.cancelled) return;
    const requirement = epoch.qualification;
    const currentProof = () => active() && !epoch.cancelled && proofEpoch.current === epoch && map.current === m && !timedOut.current;
    checking.current = true;
    try {
      if (requirement) {
        const sample = await requirement.sample();
        if (!currentProof()) return;
        if (!sample) {
          evidenceFrames.current={...evidenceFrames.current,consecutive:0};
          return;
        }
        const meaningful = sample.roads>0 && Number.isFinite(sample.projectionErrorPx) && sample.projectionErrorPx<=2;
        evidenceFrames.current=recordNativeEvidenceFrame(evidenceFrames.current,sample,meaningful&&requirement.accept(sample));
        if (evidenceFrames.current.consecutive<2) return;
        proved.current=true;
        live.current.onEvidence({...sample,elapsedMs:Date.now()-start.current});
        health('ready');
        return;
      }
      const [roads, labels, sprites, vehicles, routes, center] = await Promise.all([
        m.queryRenderedFeatures({layers:profile.roads}),
        m.queryRenderedFeatures({layers:profile.labels}),
        m.queryRenderedFeatures({layers:profile.sprites}),
        m.queryRenderedFeatures({layers:['bm-points']}),
        m.queryRenderedFeatures({layers:['bm-lines']}),
        m.getCenter(),
      ]);
      if(!currentProof())return;
      const p = await m.project(center);
      if(!currentProof())return;
      // Verify the centre and four distinct screen points, not just the centre.
      const offsets: [number,number][]=[[0,0],[50,0],[-50,0],[0,50],[0,-50]];
      const errors=await Promise.all(offsets.map(async ([dx,dy])=>{
        const original:[number,number]=[p[0]+dx,p[1]+dy];
        const back=await m.unproject(original);
        if(!currentProof())return Infinity;
        const again=await m.project(back);
        return Math.hypot(original[0]-again[0],original[1]-again[1])*PixelRatio.get();
      }));
      const error=Math.max(...errors);
      if (!currentProof()) return;
      const evidence: VectorEvidence = {roads:roads.length, labels:labels.length,
        spriteFeatures:sprites.length, vehicles:vehicles.length, routes:routes.length,
        projectionErrorPx:error, elapsedMs:Date.now()-start.current};
      const meaningful = roads.length > 0 && Number.isFinite(error) && error <= 2;
      if (!meaningful) return;
      proved.current = true;
      live.current.onEvidence(evidence);
      health('ready');
    } catch {
      if (currentProof() && requirement) {
        evidenceFrames.current = {...evidenceFrames.current,consecutive:0};
      }
      // Rendering may precede native feature readiness. Retry on a later full frame.
    } finally {
      if (proofEpoch.current === epoch) checking.current = false;
    }
  }
  async function press(event: PressEvent, long: boolean) {
    if (!active() || !live.current.interactionEnabled) return;
    const screenPoint = {x:event.point[0],y:event.point[1]};
    let hits: RendererFeatureHit[] = [];
    try {hits = await query(screenPoint);} catch { /* coordinate remains valid */ }
    if (!active() || !live.current.interactionEnabled) return;
    const payload = {rendererGeneration:generation, coordinate:coordinate(event.lngLat),screenPoint,hits};
    if (long) live.current.events.onLongPress(payload);
    else live.current.events.onPress(payload);
  }
  function changed(e: ViewStateChangeEvent) {
    const gesture=e.userInteraction && !commandPending.current;
    if (!active() || (gesture && !live.current.interactionEnabled)) return;
    commandPending.current=false;
    const c = intent.current;
    const next:RendererCamera={...c, center:coordinate(e.center), zoom:canonicalZoom(e.zoom),
      bearingDegrees:bearing(e.bearing),pitchDegrees:e.pitch,mode:gesture?'free':c.mode};
    intent.current=next;
    live.current.events.onCameraChanged({rendererGeneration:generation,
      sequence:++sequence.current, reason:gesture?'gesture':'command',camera:next});
  }
  return <View style={{flex:1}} pointerEvents={props.interactionEnabled?'auto':'none'}
    onTouchStart={()=>{if(live.current.interactionEnabled)commandPending.current=false;}}>
    <NativeMap ref={map} mapStyle={style} androidView="texture" style={{flex:1}}
      logo={false} attribution={false} touchPitch={false}
      dragPan={props.interactionEnabled} touchZoom={props.interactionEnabled}
      touchRotate={props.interactionEnabled} doubleTapZoom={props.interactionEnabled}
      doubleTapHoldZoom={props.interactionEnabled}
      onRegionDidChange={e=>changed(e.nativeEvent)}
      onPress={e=>{void press(e.nativeEvent,false);}}
      onLongPress={e=>{void press(e.nativeEvent,true);}}
      onDidFailLoadingMap={()=>{if(active()){timedOut.current=true;health('failed','style-load-failed');}}}
      onDidFinishRenderingMapFully={()=>{if(active()){nativeReady.current=true;void proveRendering();}}}
      onDidFinishRenderingFrameFully={()=>{if(active()){nativeReady.current=true;void proveRendering();}}}>
      <Camera ref={cam} initialViewState={{...nativeCamera(props.camera),padding:props.padding}}
        minZoom={nativeZoom(props.pack.minZoom)} maxZoom={nativeZoom(props.pack.maxZoom+3)} />
      <GeoJSONSource id="bm-operational" data={data}>
        <Layer id="bm-lines" type="line" filter={['==',['geometry-type'],'LineString']}
          paint={{'line-color':'#286fe8','line-width':4}} />
        <Layer id="bm-points" type="circle" filter={['==',['geometry-type'],'Point']}
          paint={{'circle-radius':['case',['==',['get','selected'],true],10,7],
            'circle-color':['match',['get','kind'],'self','#2570e8','authorised-vehicle','#168365',
              'field-vehicle','#e5a32c','diagnostic-vehicle','#9b6d9b','#e05a43'],
            'circle-opacity':['case',['==',['get','lastKnown'],true],0.45,1],
            'circle-stroke-color':'#ffffff','circle-stroke-width':2}} />
        <Layer id="bm-labels" type="symbol" filter={['==',['geometry-type'],'Point']}
          layout={{'text-field':['get','label'],'text-font':['Noto Sans Regular'],
            'text-size':12,'text-offset':[0,1.2],'text-anchor':'top'}}
          paint={{'text-color':'#17282e','text-halo-color':'#ffffff','text-halo-width':1.5}} />
      </GeoJSONSource>
    </NativeMap>
  </View>;
}
