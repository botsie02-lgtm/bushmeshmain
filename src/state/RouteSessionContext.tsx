import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import {Coordinate, distanceMeters} from '../convoy/convoy';
import {
  BushMeshOfflineRouteEngine,
  BushMeshRouteAvoidance,
  BushMeshRoutePlan,
  BushMeshRouteProfile,
  BushMeshRouteWaypoint,
  routeCoveragePoints,
  validateRoutePlan,
  validateRouteRequest,
} from '../navigation/offlineRouting';
import {
  BushMeshRouteProgress,
  calculateRouteProgress,
  prepareRouteProgressIndex,
} from '../navigation/routeProgress';
import {
  MapCoordinate,
  TripMapCoverage,
  getTripMapCoverage,
} from '../maps/offlineMapPacks';
import {eligibleNavigationFix, type EligibleNavigationFix, type NavigationEligibilityInput} from '../navigation/navigationEligibility';
import {deviationQualified, emptyDeviation, navigationSpeechCue, observeDeviation, reachedNextStop, sameNavigationSource, type NavigationSpeechCue} from '../navigation/navigationLifecycle';
import {routeSegmentsCovered} from '../navigation/routeSegmentCoverage';
import {useOfflineMaps} from './OfflineMapContext';

export type RouteSessionStatus =
  | 'idle'
  | 'engine-unavailable'
  | 'planning'
  | 'ready'
  | 'preview'
  | 'position-unavailable'
  | 'off-route'
  | 'rerouting'
  | 'arrived'
  | 'error';

type RouteEngineInfo = {
  id: string;
  version: string;
  profiles: BushMeshRouteProfile[];
  avoidances: BushMeshRouteAvoidance[];
};

type RouteSessionContextValue = {
  status: RouteSessionStatus;
  engineInfo: RouteEngineInfo | null;
  activePlan: BushMeshRoutePlan | null;
  progress: BushMeshRouteProgress | null;
  coveragePoints: MapCoordinate[];
  mapCoverage: TripMapCoverage;
  navigating: boolean;
  remainingStops: BushMeshRouteWaypoint[];
  speechCue: NavigationSpeechCue | null;
  itinerary: {destination: Coordinate; via: BushMeshRouteWaypoint[]} | null;
  startNavigation: (expectedPlanId: string) => boolean;
  profile: BushMeshRouteProfile;
  avoidances: BushMeshRouteAvoidance[];
  errorMessage: string | null;
  attachEngine: (engine: BushMeshOfflineRouteEngine | null) => void;
  setProfile: (profile: BushMeshRouteProfile) => void;
  setAvoidances: (avoidances: BushMeshRouteAvoidance[]) => void;
  planTo: (
    destination: Coordinate,
    via?: BushMeshRouteWaypoint[],
  ) => Promise<BushMeshRoutePlan | null>;
  clearRoute: () => Promise<void>;
};

const RouteSessionContext = createContext<RouteSessionContextValue | null>(null);

function statusFromProgress(progress: BushMeshRouteProgress): RouteSessionStatus {
  switch (progress.status) {
    case 'arrived':
      return 'arrived';
    case 'off-route':
      return 'off-route';
    case 'on-route':
    default:
      return 'ready';
  }
}

function messageForError(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim() !== ''
    ? error.message
    : fallback;
}

export function RouteSessionProvider({
  children,
  navigationEligibility,
}: {
  children: React.ReactNode;
  navigationEligibility?: NavigationEligibilityInput | null;
}): React.JSX.Element {
  // Worker 4 supplies canonical eligibility after central integration.
  // No legacy latestFix fallback, and no independent provider.
  const eligibilityRef = useRef(navigationEligibility);
  eligibilityRef.current = navigationEligibility;
  const getFix = useCallback(() =>
    eligibleNavigationFix(eligibilityRef.current, Date.now(), performance.now()), []);
  const {packs} = useOfflineMaps();
  const [status, setStatus] = useState<RouteSessionStatus>('idle');
  const [engineInfo, setEngineInfo] = useState<RouteEngineInfo | null>(null);
  const [activePlan, setActivePlan] = useState<BushMeshRoutePlan | null>(null);
  const [progress, setProgress] = useState<BushMeshRouteProgress | null>(null);
  const [coveragePoints, setCoveragePoints] = useState<MapCoordinate[]>([]);
  const [profile, setProfileState] =
    useState<BushMeshRouteProfile>('car');
  const [avoidances, setAvoidancesState] = useState<BushMeshRouteAvoidance[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [navigating, setNavigating] = useState(false);
  const [itinerary, setItinerary] = useState<RouteSessionContextValue['itinerary']>(null);
  const [remainingStops,setRemainingStops]=useState<BushMeshRouteWaypoint[]>([]);
  const remainingRef=useRef<BushMeshRouteWaypoint[]>([]);
  const sourceRef=useRef<EligibleNavigationFix|null>(null);
  const previewSourceRef=useRef<EligibleNavigationFix|null>(null);
  const deviationRef=useRef(emptyDeviation);
  const retryAtRef=useRef(0);
  const tripAvoidancesRef=useRef<BushMeshRouteAvoidance[]>([]);
  const progressRef = useRef<BushMeshRouteProgress | null>(null);
  const engineRef = useRef<BushMeshOfflineRouteEngine | null>(null);
  const generationRef = useRef(0);
  const previewIdRef = useRef<string | null>(null);
  const planningRef = useRef(false);
  const routeIndex = useMemo(() => activePlan ? prepareRouteProgressIndex(activePlan) : null, [activePlan]);

  const mapCoverage = useMemo(
    () => {
      const points = getTripMapCoverage(packs, coveragePoints);
      return {...points, complete: points.complete &&
        activePlan !== null && routeSegmentsCovered(activePlan.geometry, packs)};
    },
    [packs, coveragePoints, activePlan],
  );

  const attachEngine = useCallback((engine: BushMeshOfflineRouteEngine | null) => {
    generationRef.current += 1;
    previewIdRef.current = null;
    planningRef.current = false;
    const previous = engineRef.current;
    engineRef.current = engine;
    if (previous && previous !== engine) {
      void previous.cancelActiveRoute().catch(() => undefined);
    }
    setNavigating(false);
    setItinerary(null);
    remainingRef.current=[];
    setRemainingStops([]);
    sourceRef.current=null;
    previewSourceRef.current=null;
    deviationRef.current=emptyDeviation;
    retryAtRef.current=0;
    progressRef.current = null;
    setActivePlan(null);
    setProgress(null);
    setCoveragePoints([]);
    setErrorMessage(null);

    if (engine === null) {
      setEngineInfo(null);
      setStatus('idle');
      return;
    }

    setEngineInfo({
      id: engine.id,
      version: engine.version,
      profiles: [...engine.capabilities.profiles],
      avoidances: [...engine.capabilities.supportedAvoidances],
    });
    setStatus('idle');
  }, []);

  const setProfile = useCallback((next: BushMeshRouteProfile) => {
    setProfileState(next);
  }, []);

  const setAvoidances = useCallback((next: BushMeshRouteAvoidance[]) => {
    setAvoidancesState([...new Set(next)]);
  }, []);

  const planTo = useCallback(
    async (
      destination: Coordinate,
      via: BushMeshRouteWaypoint[] = [],
    ): Promise<BushMeshRoutePlan | null> => {
      const engine = engineRef.current;
      const generation = ++generationRef.current;
      const wasPlanning = planningRef.current;
      previewIdRef.current = null;
      planningRef.current = false;
      setNavigating(false);
      setActivePlan(null);
      setProgress(null);
      progressRef.current = null;
      setCoveragePoints([]);
      setItinerary(null);
      remainingRef.current=[];
      setRemainingStops([]);
      sourceRef.current=null;
      previewSourceRef.current=null;
      deviationRef.current=emptyDeviation;
      retryAtRef.current=0;
      if (wasPlanning && engine) {
        // Native work may still be outstanding. Adapter can report BUSY.
        try { await engine.cancelActiveRoute(); } catch { /* delivery generation already invalidated */ }
        if (generationRef.current !== generation) return null;
      }
      if (engine === null) {
        setStatus('engine-unavailable');
        setErrorMessage(
          'No offline routing engine is attached. Direct-bearing navigation remains available.',
        );
        return null;
      }
      const latestFix = getFix();
      if (latestFix === null) {
        setStatus('error');
        setErrorMessage('A current explicitly eligible canonical GPS fix is required before planning a route.');
        return null;
      }
      if (!engine.capabilities.profiles.includes(profile)) {
        setStatus('error');
        setErrorMessage(`The active routing engine does not support ${profile}.`);
        return null;
      }

      const unsupportedAvoidance = avoidances.find(
        avoidance =>
          !engine.capabilities.supportedAvoidances.includes(avoidance),
      );
      if (unsupportedAvoidance) {
        setStatus('error');
        setErrorMessage(
          `The active routing engine does not support avoiding ${unsupportedAvoidance}.`,
        );
        return null;
      }

      const request = {
        start: {
          latitude: latestFix.latitude,
          longitude: latestFix.longitude,
        },
        destination: {...destination},
        via: via.map(point => ({...point})),
        profile,
        avoid: [...avoidances],
      };
      try {
        validateRouteRequest(request);
      } catch (error) {
        setStatus('error');
        setErrorMessage(messageForError(error, 'Invalid route request.'));
        return null;
      }
      setItinerary({destination: {...destination}, via: via.map(point => ({...point}))});
      remainingRef.current=via.map(point=>({...point}));
      setRemainingStops(remainingRef.current);
      planningRef.current = true;
      setStatus('planning');
      setErrorMessage(null);

      try {
        const ready = await engine.isReady();
        if (generationRef.current !== generation) {
          return null;
        }
        if (!ready) {
          setStatus('engine-unavailable');
          setErrorMessage(
            'The offline routing engine is installed but its local routing data is not ready.',
          );
          return null;
        }

        const fresh = getFix();
        if (!fresh || fresh.sourceInstanceId !== latestFix.sourceInstanceId ||
            fresh.sessionGeneration !== latestFix.sessionGeneration) {
          setStatus('position-unavailable');
          setErrorMessage('Canonical position expired or changed before route calculation.');
          return null;
        }
        request.start = {latitude:fresh.latitude,longitude:fresh.longitude};
        const plan = await engine.route(request);
        if (generationRef.current !== generation) {
          return null;
        }
        validateRoutePlan(plan);

        const after = getFix();
        if (!after || after.sourceInstanceId !== fresh.sourceInstanceId ||
            after.sessionGeneration !== fresh.sessionGeneration || distanceMeters(after,request.start)>100) {
          setStatus('position-unavailable');
          setErrorMessage('Canonical position expired, changed or moved during route calculation.');
          return null;
        }
        tripAvoidancesRef.current=[...request.avoid];
        previewSourceRef.current=after;
        previewIdRef.current=plan.id;
        setActivePlan(plan);
        setProgress(null);
        setCoveragePoints(routeCoveragePoints(plan.geometry));
        setStatus('preview');
        setErrorMessage(null);
        return plan;
      } catch (error) {
        if (generationRef.current !== generation) {
          return null;
        }
        setActivePlan(null);
        setProgress(null);
        setCoveragePoints([]);
        setStatus('error');
        setErrorMessage(messageForError(error, 'Offline route planning failed.'));
        return null;
      } finally {
        if (generationRef.current === generation) planningRef.current = false;
      }
    },
    [avoidances, getFix, profile],
  );

  const startNavigation = useCallback((expectedPlanId: string): boolean => {
    const fix = getFix();
    if (status !== 'preview' || !activePlan || activePlan.id !== expectedPlanId ||
        previewIdRef.current !== expectedPlanId || !fix || !routeIndex ||
        !previewSourceRef.current || !sameNavigationSource(previewSourceRef.current,fix)) {
      return false;
    }
    const next = calculateRouteProgress(activePlan, fix, {
      horizontalAccuracyMeters: fix.accuracyMeters, allowArrival: false, index:routeIndex,
    });
    if (next.status === 'off-route' || next.distanceAlongRouteMeters > 100) {
      return false;
    }
    previewIdRef.current=null;
    sourceRef.current=fix;
    deviationRef.current=emptyDeviation;
    progressRef.current = next;
    setProgress(next);
    setNavigating(true);
    setStatus('ready');
    return true;
  }, [activePlan, getFix, status, routeIndex]);

  const clearRoute = useCallback(async (): Promise<void> => {
    generationRef.current += 1;
    previewIdRef.current=null;
    planningRef.current=false;
    const engine = engineRef.current;
    setNavigating(false);
    setItinerary(null);
    remainingRef.current=[];
    setRemainingStops([]);
    sourceRef.current=null;
    previewSourceRef.current=null;
    deviationRef.current=emptyDeviation;
    retryAtRef.current=0;
    progressRef.current = null;
    setActivePlan(null);
    setProgress(null);
    setCoveragePoints([]);
    setErrorMessage(null);
    setStatus('idle');

    if (engine !== null) {
      try {
        await engine.cancelActiveRoute();
      } catch {
        // Route state is already cleared locally; engine cancellation is best effort.
      }
    }
  }, []);

  useEffect(() => {
    // Unmount invalidates pending results. Native owner must settle its work.
    return () => {
      generationRef.current++;
      void engineRef.current?.cancelActiveRoute().catch(()=>undefined);
    };
  }, []);

  useEffect(() => {
    if (activePlan === null || !navigating || !routeIndex || !itinerary) return;
    const update = () => {
      const latestFix = getFix();
      if (!latestFix || !sourceRef.current || !sameNavigationSource(sourceRef.current,latestFix)) {
        deviationRef.current=emptyDeviation;
        setProgress(null);
        setStatus('position-unavailable');
        if(planningRef.current){
          generationRef.current++;
          planningRef.current=false;
          void engineRef.current?.cancelActiveRoute().catch(()=>undefined);
        }
        if(latestFix&&sourceRef.current&&!sameNavigationSource(sourceRef.current,latestFix)){
          generationRef.current++;
          planningRef.current=false;
          setNavigating(false);
          void engineRef.current?.cancelActiveRoute().catch(()=>undefined);
        }
        return;
      }
      if(planningRef.current)return;
      try {
        const next = calculateRouteProgress(activePlan, latestFix, {
          horizontalAccuracyMeters: latestFix.accuracyMeters,
          previous: progressRef.current,
          allowArrival: progressRef.current !== null && remainingRef.current.length===0,
          index: routeIndex,
        });
        if (next.status !== 'off-route') {
          progressRef.current = next;
          if(reachedNextStop(activePlan,routeIndex,next,latestFix,remainingRef.current)){
            remainingRef.current=remainingRef.current.slice(1);
            setRemainingStops(remainingRef.current);
          }
        }
        setProgress(next);
        setStatus(statusFromProgress(next));
        if (next.status === 'arrived') {setNavigating(false);return;}
        deviationRef.current=observeDeviation(deviationRef.current,latestFix,next.status==='off-route');
        const engine=engineRef.current;
        if(!engine||!deviationQualified(deviationRef.current)||performance.now()<retryAtRef.current)return;
        // Preserve active itinerary; only remaining stops are submitted. New
        // plan belongs to the already confirmed driving session.
        const generation=++generationRef.current;
        planningRef.current=true;
        retryAtRef.current=performance.now()+15000;
        deviationRef.current=emptyDeviation;
        setStatus('rerouting');
        setProgress(null);
        const request={start:{latitude:latestFix.latitude,longitude:latestFix.longitude},
          destination:{...itinerary.destination},via:remainingRef.current.map(p=>({...p})),
          profile:activePlan.profile,avoid:[...tripAvoidancesRef.current]};
        void (async()=>{
          try{
            validateRouteRequest(request);
            if(!await engine.isReady())throw new Error('Offline graph unavailable.');
            if(generationRef.current!==generation)return;
            const fresh=getFix();
            if(!fresh||!sameNavigationSource(latestFix,fresh))throw new Error('Position unavailable.');
            request.start={latitude:fresh.latitude,longitude:fresh.longitude};
            const plan=await engine.route(request);
            if(generationRef.current!==generation)return;
            validateRoutePlan(plan);
            const after=getFix();
            if(!after||!sameNavigationSource(fresh,after)||distanceMeters(after,request.start)>100)
              throw new Error('Position changed during rerouting.');
            const index=prepareRouteProgressIndex(plan);
            const initial=calculateRouteProgress(plan,after,{index,allowArrival:false,horizontalAccuracyMeters:after.accuracyMeters});
            if(initial.status==='off-route'||initial.distanceAlongRouteMeters>100)
              throw new Error('Replacement route cannot be matched at its start.');
            const points=routeCoveragePoints(plan.geometry);
            sourceRef.current=after;
            progressRef.current=initial;
            setActivePlan(plan);
            setCoveragePoints(points);
            setProgress(initial);
            setStatus('ready');
            setErrorMessage(null);
          }catch(error){
            if(generationRef.current===generation){
              setProgress(null);
              setStatus('off-route');
              setErrorMessage(messageForError(error,'Offline rerouting failed.'));
            }
          }finally{
            if(generationRef.current===generation)planningRef.current=false;
          }
        })();
      } catch (error) {
        setProgress(null);
        setStatus('error');
        setErrorMessage(messageForError(error, 'Route progress could not be updated.'));
      }
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [activePlan, navigating, navigationEligibility, getFix, routeIndex, itinerary]);

  const speechCue=useMemo(()=>navigationSpeechCue(activePlan,progress,navigating&&status==='ready',generationRef.current),[activePlan,progress,navigating,status]);
  const value = useMemo<RouteSessionContextValue>(
    () => ({
      status,
      engineInfo,
      activePlan,
      progress,
      coveragePoints,
      mapCoverage,
      navigating,
      remainingStops,
      speechCue,
      itinerary,
      startNavigation,
      profile,
      avoidances,
      errorMessage,
      attachEngine,
      setProfile,
      setAvoidances,
      planTo,
      clearRoute,
    }),
    [
      status,
      engineInfo,
      activePlan,
      progress,
      coveragePoints,
      mapCoverage,
      navigating,
      remainingStops,
      speechCue,
      itinerary,
      startNavigation,
      profile,
      avoidances,
      errorMessage,
      attachEngine,
      setProfile,
      setAvoidances,
      planTo,
      clearRoute,
    ],
  );

  return (
    <RouteSessionContext.Provider value={value}>
      {children}
    </RouteSessionContext.Provider>
  );
}

export function useRouteSession(): RouteSessionContextValue {
  const context = useContext(RouteSessionContext);
  if (!context) {
    throw new Error('useRouteSession must be used inside RouteSessionProvider');
  }
  return context;
}
