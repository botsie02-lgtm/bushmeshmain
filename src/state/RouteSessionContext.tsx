import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import {Coordinate} from '../convoy/convoy';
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
} from '../navigation/routeProgress';
import {
  MapCoordinate,
  TripMapCoverage,
  getTripMapCoverage,
} from '../maps/offlineMapPacks';
import {eligibleNavigationFix, type NavigationEligibilityInput} from '../navigation/navigationEligibility';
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
  const progressRef = useRef<BushMeshRouteProgress | null>(null);
  const engineRef = useRef<BushMeshOfflineRouteEngine | null>(null);
  const generationRef = useRef(0);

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
    const previous = engineRef.current;
    engineRef.current = engine;
    if (previous && previous !== engine) {
      void previous.cancelActiveRoute().catch(() => undefined);
    }
    setNavigating(false);
    setItinerary(null);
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
      setNavigating(false);
      setActivePlan(null);
      setProgress(null);
      progressRef.current = null;
      setCoveragePoints([]);
      setItinerary({destination: {...destination}, via: via.map(point => ({...point}))});

      const generation = generationRef.current + 1;
      generationRef.current = generation;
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

        const plan = await engine.route(request);
        if (generationRef.current !== generation) {
          return null;
        }
        validateRoutePlan(plan);

        if (!getFix()) {
          setStatus('position-unavailable');
          setErrorMessage('Canonical position expired during route calculation.');
          return null;
        }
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
      }
    },
    [avoidances, getFix, profile],
  );

  const startNavigation = useCallback((expectedPlanId: string): boolean => {
    const fix = getFix();
    if (status !== 'preview' || !activePlan || activePlan.id !== expectedPlanId || !fix) {
      return false;
    }
    const next = calculateRouteProgress(activePlan, fix, {
      horizontalAccuracyMeters: fix.accuracyMeters, allowArrival: false,
    });
    if (next.status === 'off-route' || next.distanceAlongRouteMeters > 100) {
      return false;
    }
    progressRef.current = next;
    setProgress(next);
    setNavigating(true);
    setStatus('ready');
    return true;
  }, [activePlan, getFix, status]);

  const clearRoute = useCallback(async (): Promise<void> => {
    generationRef.current += 1;
    const engine = engineRef.current;
    setNavigating(false);
    setItinerary(null);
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
    if (activePlan === null || !navigating) return;
    const update = () => {
      const latestFix = getFix();
      if (!latestFix) {
        setProgress(null);
        setStatus('position-unavailable');
        return;
      }
      try {
        const next = calculateRouteProgress(activePlan, latestFix, {
          horizontalAccuracyMeters: latestFix.accuracyMeters,
          previous: progressRef.current,
          allowArrival: progressRef.current !== null,
        });
        if (next.status !== 'off-route') progressRef.current = next;
        setProgress(next);
        setStatus(statusFromProgress(next));
        if (next.status === 'arrived') setNavigating(false);
      } catch (error) {
        setStatus('error');
        setErrorMessage(messageForError(error, 'Route progress could not be updated.'));
      }
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [activePlan, navigating, navigationEligibility, getFix]);

  const value = useMemo<RouteSessionContextValue>(
    () => ({
      status,
      engineInfo,
      activePlan,
      progress,
      coveragePoints,
      mapCoverage,
      navigating,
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
