import React, {useCallback, useEffect, useRef, useState} from 'react';
import {NativeModules, Pressable, StyleSheet, Text, View} from 'react-native';
import {SafeAreaProvider, SafeAreaView} from 'react-native-safe-area-context';
import {ConvoyMap} from '../ConvoyMap';
import type {BushMeshMapPackCatalogEntry} from '../mapPackCatalog';
import {buildConvoyMapScene} from '../convoyMapModel';
import type {ConvoyMapPoint} from '../convoyMapModel';
import {operationalBoundsForCoordinates} from '../operationalPicture';
import {nativeMapPacks} from '../../native/NativeMapPacks';
import {MapLibreConvoyRenderer} from './MapLibreConvoyRenderer';
import type {VectorEvidence, NativeFrameEvidence} from './MapLibreConvoyRenderer';
import {meetsOverviewEvidence} from './rendererModel';
import type {RendererCamera, RendererHandle, RendererScene, VerifiedRenderPackage} from './rendererContract';

const native = NativeModules.BushMeshVectorFixture as {
  acquire(id:string): Promise<VerifiedRenderPackage>;
  remoteAttempts(): Promise<number>;
  corruptFixture(): Promise<boolean>;
  awaitDestroyed(handleId:string): Promise<boolean>;
  discardUnpublished(handleId:string): Promise<boolean>;
  sampleOverview(handleId:string,night:boolean): Promise<NativeFrameEvidence|null>;
};
const home = {latitude:-37.053,longitude:146.088};
const initialCamera: RendererCamera = {center:home,zoom:13,bearingDegrees:0,pitchDegrees:0,
  mode:'free',orientation:'north-up'};
// Actual named Mansfield and caravan-site POI geometry decoded from the pinned archives.
// OpenMapTiles POI tiles are populated at native zoom 14, not at overview zoom 12.
const symbolDetailCamera: RendererCamera = {...initialCamera,center:{latitude:-37.053,longitude:146.085},zoom:15};
const fixtureId = 'high-country-fixture-v1';
const planetilerId = 'bushmesh-vic-high-country-vector-v2-carto-v1';
function makeScene(step: number): RendererScene {
  const now = Date.now();
  const fix = (latitude:number,longitude:number) => ({latitude,longitude,receivedAtMs:now,headingDegrees:45});
  return {revision:step,authorisedScene:buildConvoyMapScene(fix(home.latitude,home.longitude),[
    {id:'fixture-2',label:'TEST vehicle 2',position:fix(-37.049+step*0.004,146.096)},
    {id:'fixture-3',label:'TEST vehicle 3',position:fix(-37.060,146.100)},
  ],now),liveFieldPositions:[],diagnosticFieldPositions:[],selectedFeatureId:'fixture-2',
    overlays:[{id:'fixture-line',label:'TEST geometry, not routed',kind:'route',
      points:[home,{latitude:-37.049+step*0.004,longitude:146.096},{latitude:-37.060,longitude:146.100}]}]};
}
function rasterFix(point: ConvoyMapPoint, observedAtMs: number) {
  return {...point.coordinate, headingDegrees:point.headingDegrees,
    accuracyMeters:point.accuracyMeters, receivedAtMs:Math.max(0,observedAtMs-point.ageSeconds*1000)};
}
function Button({title,onPress}:{title:string;onPress:()=>void}){
  return <Pressable accessibilityRole="button" accessibilityLabel={title} onPress={onPress}
    style={styles.control}><Text style={styles.controlText}>{title}</Text></Pressable>;
}
function Harness() {
  const selectedPack = useRef(fixtureId);
  const publishedPack = useRef<VerifiedRenderPackage|null>(null);
  const transitioning = useRef(false);
  const [pack,setPack] = useState<VerifiedRenderPackage|null>(null);
  const [raster,setRaster] = useState<BushMeshMapPackCatalogEntry[]>([]);
  const [kind,setKind] = useState<'loading'|'vector'|'raster'>('loading');
  const [generation,setGeneration] = useState(1);
  const [camera,setCamera] = useState(initialCamera);
  const currentCamera = useRef(initialCamera);
  const [observed,setObserved] = useState(initialCamera);
  const [hit,setHit] = useState('not tested');
  const [frameHit,setFrameHit] = useState('not tested');
  const [mapSize,setMapSize] = useState({width:0,height:0});
  const [scene,setScene] = useState(()=>makeScene(0));
  const sceneObservedAt = useRef(Date.now());
  const [night,setNight] = useState(false);
  const [blocked,setBlocked] = useState(false);
  const [phase,setPhase] = useState('initialising');
  const [evidence,setEvidence] = useState<VectorEvidence|null>(null);
  const [attempts,setAttempts] = useState(0);
  const [presses,setPresses] = useState(0);
  const [reason,setReason] = useState('');
  const handle = useRef<RendererHandle>(null);
  const token = useRef({serial:0});
  const fallback = useCallback((why:string)=>{
    setReason(why);setKind('raster');setPhase('fallback');
  },[]);
  const open = useCallback(async (id:string, corrupt=false, nextNight?:boolean)=>{
    if(transitioning.current)return;
    transitioning.current=true;
    const lifetime=token.current;
    const request=++lifetime.serial;
    const previous=publishedPack.current;
    setKind('loading');setPhase('initialising');setEvidence(null);
    try {
      // Native post-destruction acknowledgement, not a JS delay. On timeout fail
      // closed: preserve the old handle and never mutate a live package.
      if(previous){await native.awaitDestroyed(previous.handleId);publishedPack.current=null;}
      if(request!==lifetime.serial)return;
      if (corrupt) await native.corruptFixture();
      if(request!==lifetime.serial)return;
      const p=await native.acquire(id);
      if(request!==lifetime.serial){await native.discardUnpublished(p.handleId);return;}
      publishedPack.current=p;
      selectedPack.current=p.packId;
      if(nextNight!==undefined)setNight(nextNight);
      setPack(p);setCamera(currentCamera.current);
      setGeneration(x=>x+1);setKind('vector');
    } catch {
      if (request===lifetime.serial) fallback(corrupt?'corrupt package rejected':'missing or invalid package');
    } finally{transitioning.current=false;}
  },[fallback]);
  useEffect(()=>{
    const lifetime=token.current;
    let disposed=false;
    void nativeMapPacks.provisionBundledMaps().then(result=>{
      if(!disposed&&result) setRaster([{manifest:result.manifest,artifact:result.artifact,installState:'ready',lastError:null}]);
    }).catch(()=>{});
    void open(fixtureId);
    const interval=setInterval(()=>{void native.remoteAttempts().then(value=>{if(!disposed)setAttempts(value);});},1000);
    return ()=>{disposed=true;clearInterval(interval);lifetime.serial++;};
  },[open]);
  const command=(mode:RendererCamera['mode'])=>{
    let c={...currentCamera.current,mode};
    if(mode==='follow-self') c={...c,center:home};
    if(mode==='follow-vehicle') c={...c,center:scene.authorisedScene.points.find(p=>p.id==='fixture-2')?.coordinate??home};
    currentCamera.current=c;setCamera(c);setObserved(o=>({...o,mode}));
    if(mode==='frame-convoy') {
      const points=scene.authorisedScene.points;
      const fresh=points.filter(p=>!p.lastKnown);
      const bounds=operationalBoundsForCoordinates((fresh.length?fresh:points).map(p=>p.coordinate));
      if(bounds) handle.current?.fitBounds(bounds,{top:40,bottom:40,left:40,right:40});
    } else handle.current?.setCamera(c,true);
  };
  const move=()=>{
    const next=makeScene(scene.revision+1);sceneObservedAt.current=Date.now();setScene(next);setHit('not tested');
    if(currentCamera.current.mode==='follow-vehicle'){
      const c={...currentCamera.current,center:next.authorisedScene.points.find(p=>p.id==='fixture-2')?.coordinate??home};
      currentCamera.current=c;handle.current?.setCamera(c,true);
    }
  };
  const verifyVehicle=async()=>{
    const p=scene.authorisedScene.points.find(v=>v.id==='fixture-2');
    if(!p||!handle.current)return;
    setHit('checking');
    try{
      const h=handle.current;
      const pixel=await h.project(p.coordinate);
      const hits=pixel?await h.queryFeatures(pixel):[];
      let previousGone=true;
      let previousPixel:null|{x:number;y:number}=null;
      let previousHits:readonly import('./rendererContract').RendererFeatureHit[]=[];
      if(scene.revision>0){
        const previous=makeScene(scene.revision-1).authorisedScene.points.find(v=>v.id==='fixture-2');
        previousPixel=previous?await h.project(previous.coordinate):null;
        previousHits=previousPixel?await h.queryFeatures(previousPixel):[];
        previousGone=!previousHits.some(x=>x.kind==='authorised-vehicle'&&x.featureId===p.id);
      }
      const route=hits.some(x=>x.kind==='route'&&x.featureId==='fixture-line');
      const currentFound=hits.some(x=>x.kind==='authorised-vehicle'&&x.featureId===p.id);
      // Diagnostic APK only: retain actual bridge points and returned identities.
      console.info('VEHICLE_HIT_QUERY',JSON.stringify({generation,revision:scene.revision,
        coordinate:p.coordinate,pixel,previousPixel,hits:hits.map(x=>[x.kind,x.featureId]),
        previousHits:previousHits.map(x=>[x.kind,x.featureId]),currentFound,previousGone,route}));
      // Report all three independent geometry assertions; no silent retry or relaxed threshold.
      setHit(currentFound&&previousGone&&route?'PASS':`FAIL current=${currentFound} oldGone=${previousGone} route=${route}`);
    }catch{setHit('FAIL');}
  };
  const verifyFrame=async()=>{
    setFrameHit('checking');
    const h=handle.current;
    if(!h){setFrameHit('FAIL');return;}
    try{
      const pixels=await Promise.all(scene.authorisedScene.points.map(p=>h.project(p.coordinate)));
      setFrameHit(pixels.length>0&&pixels.every(p=>p&&p.x>=0&&p.y>=0&&p.x<=mapSize.width&&p.y<=mapSize.height)?'PASS':'FAIL');
    }catch{setFrameHit('FAIL');}
  };
  const setTestCamera=(next:RendererCamera)=>{currentCamera.current=next;setCamera(next);setObserved(o=>({...o,mode:next.mode}));handle.current?.setCamera(next,false);};
  const reset=()=>setTestCamera(initialCamera);
  return <SafeAreaView style={styles.root} edges={['top','bottom']}>
    <Text style={styles.title}>BushMesh VECTOR FEASIBILITY · TEST ONLY</Text>
    <Text testID="vector-status" style={styles.status}>{kind==='vector'&&phase==='ready'&&evidence?
      'VECTOR_READY generation='+generation+' pack='+pack?.layerProfile+' roads='+evidence.roads+' labels='+evidence.labels+
      ' sprites='+evidence.spriteFeatures+' vehicles='+evidence.vehicles+' routes='+evidence.routes+' projection='+evidence.projectionErrorPx.toFixed(3)+' renderMs='+evidence.elapsedMs:
      kind==='raster'?'RASTER_FALLBACK '+reason:'VECTOR_'+phase}</Text>
    <Text testID="vector-counters">Remote attempts: {attempts} · Map presses: {presses} · Scene: {scene.revision}</Text>
    <Text testID="vector-camera">Camera: {observed.center.latitude.toFixed(5)},{observed.center.longitude.toFixed(5)} zoom={observed.zoom.toFixed(2)} bearing={observed.bearingDegrees.toFixed(2)} mode={observed.mode}</Text>
    <Text testID="vector-hit">Vehicle hit: {hit}</Text>
    <Text testID="vector-frame">Frame hit: {frameHit}</Text>
    <View testID="vector-map-host" style={styles.map} onLayout={e=>setMapSize(e.nativeEvent.layout)}>
      {kind==='vector'&&pack?<MapLibreConvoyRenderer key={generation} generation={generation}
        scene={scene} camera={camera} padding={{top:0,right:0,bottom:0,left:0}}
        pack={pack} night={night} interactionEnabled={!blocked} handle={handle}
        qualification={pack.layerProfile==='tippecanoe' && Math.abs(camera.zoom-initialCamera.zoom)<0.05 &&
          Math.abs(camera.center.latitude-home.latitude)<0.0002 && Math.abs(camera.center.longitude-home.longitude)<0.0002 ?
          {sample:()=>native.sampleOverview(pack.handleId,night),
            accept:e=>meetsOverviewEvidence(e) && Math.abs(e.center.latitude-home.latitude)<0.0002 &&
              Math.abs(e.center.longitude-home.longitude)<0.0002 && Math.abs(e.nativeZoom-12)<0.05} : undefined}
        onEvidence={setEvidence} events={{
          onHealthChanged:h=>{if(h.generation===generation){setPhase(h.phase);if(h.phase==='failed')fallback(h.errorCode??'native error');}},
          onCameraChanged:e=>{if(e.rendererGeneration===generation){currentCamera.current=e.camera;setObserved(e.camera);}},
          onPress:e=>{if(e.rendererGeneration===generation&&!blocked)setPresses(x=>x+1);},
          onLongPress:e=>{if(e.rendererGeneration===generation&&!blocked)setPresses(x=>x+1);},
        }}/>:kind==='raster'?
        <ConvoyMap activeConvoyId="vector-feasibility-test"
          authorisedMembers={[
            ...scene.authorisedScene.points.filter(p=>p.kind==='member').map(p=>({id:p.id,label:p.label,position:rasterFix(p,sceneObservedAt.current)})),
            ...scene.authorisedScene.missingMembers.map(p=>({...p,position:null})),
          ]}
          selfFix={scene.authorisedScene.self?rasterFix(scene.authorisedScene.self,sceneObservedAt.current):null}
          overlays={scene.overlays} liveFieldPositions={scene.liveFieldPositions}
          fieldChannelPositions={scene.diagnosticFieldPositions}
          restoredBrowsingCamera={{center:currentCamera.current.center,zoom:currentCamera.current.zoom}}
          packCatalog={raster} height={Math.max(1,mapSize.height)}/>:<Text>Verifying local fixture</Text>}
      {blocked?<View style={styles.blocker}><Text>Blocking overlay test</Text>
        <Button title="Close overlay" onPress={()=>setBlocked(false)}/></View>:null}
    </View>
    <Text>{pack?.attribution??'© OpenStreetMap contributors · ODbL'} · TEST overlays</Text>
    <View style={styles.row}><Button title="Cycle renderer" onPress={()=>void open(selectedPack.current)}/>
      <Button title="Move vehicle" onPress={move}/>
      <Button title="Overlay" onPress={()=>setBlocked(true)}/></View>
    <View style={styles.row}><Button title="Follow self" onPress={()=>command('follow-self')}/>
      <Button title="Follow vehicle" onPress={()=>command('follow-vehicle')}/>
      <Button title="Frame convoy" onPress={()=>command('frame-convoy')}/></View>
    <View style={styles.row}><Button title="Check vehicle" onPress={()=>void verifyVehicle()}/><Button title="Check frame" onPress={()=>void verifyFrame()}/><Button title="Reset camera" onPress={reset}/></View>
    <View style={styles.row}><Button title="Tippecanoe" onPress={()=>void open(fixtureId)}/><Button title="Symbol detail" onPress={()=>setTestCamera(symbolDetailCamera)}/><Button title="Planetiler" onPress={()=>void open(planetilerId)}/></View>
    <View style={styles.row}><Button title="Day/night" onPress={()=>void open(selectedPack.current,false,!night)}/>
      <Button title="Missing package" onPress={()=>void open('missing')}/>
      <Button title="Corrupt package" onPress={()=>void open(selectedPack.current,true)}/></View>
  </SafeAreaView>;
}
export default function VectorFeasibilityApp(){return <SafeAreaProvider><Harness/></SafeAreaProvider>;}
const styles=StyleSheet.create({root:{flex:1,backgroundColor:'#eef2f2'},title:{fontSize:16,fontWeight:'bold'},
  status:{fontSize:13,color:'#174b38'},map:{flex:1,overflow:'hidden'},
  row:{flexDirection:'row',gap:2,marginTop:2},
  control:{flex:1,minWidth:0,minHeight:34,justifyContent:'center',alignItems:'center',paddingHorizontal:2,backgroundColor:'#2268a5',borderRadius:3},
  controlText:{color:'#ffffff',fontSize:11,fontWeight:'600',textAlign:'center'},
  blocker:{position:'absolute',top:0,right:0,bottom:0,left:0,backgroundColor:'#e1e7e8',alignItems:'center',justifyContent:'center'}});
