import React, {useEffect, useRef, useState} from 'react';
import {NativeModules, Text, View} from 'react-native';
import type {RendererCamera, RendererEvents, RendererHandle, RendererScene, VerifiedRenderPackage} from './rendererContract';

type Port = {acquire(): Promise<VerifiedRenderPackage>; discardUnpublished(id: string): Promise<boolean>; awaitDestroyed(id: string): Promise<boolean>};
const port = NativeModules.BushMeshOperationalVector as Port | undefined;
export const operationalVectorAvailable = () => !!port;
const Renderer = React.lazy(() => import('./MapLibreConvoyRenderer').then(m => ({default: m.MapLibreConvoyRenderer})));
const padding = {top: 0, right: 0, bottom: 0, left: 0};
let nextGeneration = 0;

export function OperationalVectorMap({scene, camera, night, interactionEnabled, onCameraChanged, onPress, onFailure}: {
  scene: RendererScene; camera: RendererCamera; night: boolean; interactionEnabled: boolean;
  onCameraChanged: RendererEvents['onCameraChanged']; onPress: RendererEvents['onPress']; onFailure: () => void;
}) {
  const [generation] = useState(() => ++nextGeneration);
  const [pack, setPack] = useState<VerifiedRenderPackage | null>(null);
  const [ready, setReady] = useState(false);
  const handle = useRef<RendererHandle>(null);
  const failure = useRef(onFailure); failure.current = onFailure;
  const cameraRef = useRef(camera); cameraRef.current = camera;
  const applied = useRef('');
  useEffect(() => {
    let current = true;
    let acquired: VerifiedRenderPackage | null = null;
    if (!port) {failure.current(); return;}
    void port.acquire().then(value => {
      if (!current) {void port.discardUnpublished(value.handleId).catch(() => undefined); return;}
      if (value.manifestSha256 !== '9fcc933a404bca27cf14b9bae629b22d1a6b14e7ec72d8f0632c14334e56678a' ||
          value.packId !== 'bushmesh-vic-high-country-vector-v2-carto-v1' || value.layerProfile !== 'openmaptiles') {
        void port.discardUnpublished(value.handleId).catch(() => undefined); failure.current(); return;
      }
      acquired = value;
      setPack(value);
    }).catch(() => {if (current) failure.current();});
    return () => {
      current = false;
      // Mounted leases are closed by SDK destruction; a never-bound acquisition
      // is discarded only after the native destruction wait has expired.
      if (acquired) {
        const id = acquired.handleId;
        void port.awaitDestroyed(id).catch(() => port.discardUnpublished(id)).catch(() => undefined);
      }
    };
  }, []);
  const key = JSON.stringify(camera);
  useEffect(() => {
    if (!ready || applied.current === key) return;
    applied.current = key;
    handle.current?.setCamera(cameraRef.current, false);
  }, [key, ready]);
  if (!pack) return null;
  const inBounds = camera.center.longitude >= pack.bounds.west && camera.center.longitude <= pack.bounds.east &&
    camera.center.latitude >= pack.bounds.south && camera.center.latitude <= pack.bounds.north;
  // A camera outside verified coverage is handed back to raster by the parent.
  if (!inBounds) return null;
  return <View style={{position: 'absolute', top: 0, left: 0, right: 0, bottom: 0}} pointerEvents={interactionEnabled ? 'auto' : 'none'}>
    <React.Suspense fallback={null}>
      <Renderer generation={generation} scene={scene} camera={camera} padding={padding} pack={pack} night={night}
        interactionEnabled={interactionEnabled && ready} handle={handle}
        onEvidence={e => {
          console.info('OPERATIONAL_VECTOR_RENDER roads='+e.roads+' labels='+e.labels+' vehicles='+e.vehicles+' routes='+e.routes);
        }}
        events={{
          onHealthChanged: h => {
            if (h.generation !== generation) return;
            setReady(h.phase === 'ready');
            if (h.phase === 'ready') {applied.current = ''; }
            if (h.phase === 'failed') failure.current();
          },
          onCameraChanged: e => {
            if (e.reason === 'gesture') {applied.current = JSON.stringify(e.camera); onCameraChanged(e);}
          },
          onPress, onLongPress: onPress,
        }} />
    </React.Suspense>
    {ready ? <View pointerEvents="none" style={{position:'absolute',left:8,bottom:8,backgroundColor:'#17232B',padding:4}}>
      <Text testID="operational-vector-ready" style={{color:'#ffffff'}}>{night ? 'Offline vector · Night' : 'Offline vector · Day'}</Text>
      <Text style={{color:'#ffffff',fontSize:10}}>{pack.attribution}</Text>
    </View> : null}
  </View>;
}
