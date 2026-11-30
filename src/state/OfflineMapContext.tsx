import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import {
  BushMeshMapPackCatalogEntry,
  applyVerifiedMapPackArtifact,
  markMapPackInstalling,
  markMapPackInvalid,
  markMapPackNotInstalled,
  offlineMapPacksFromCatalog,
  registerMapPackManifest as registerCatalogManifest,
  removeMapPackCatalogEntry,
} from '../maps/mapPackCatalog';
import {BushMeshMapPackManifestV1} from '../maps/mapPackManifest';
import {revalidateRestoredMapCatalog} from '../maps/mapPackRecovery';
import {
  MapCoordinate,
  OfflineMapPack,
  TripMapCoverage,
  getTripMapCoverage,
} from '../maps/offlineMapPacks';
import {
  BushMeshMapPackProgress,
  BUILTIN_AUSTRALIA_ID,
  nativeMapPacks,
} from '../native/NativeMapPacks';
import {androidMapStatePersistence} from '../persistence/AndroidMapStatePersistence';
import {createMapStateSnapshot, isValidMapBrowsingCamera, MapBrowsingCamera} from '../persistence/mapStateSnapshot';

export type MapPersistenceStatus =
  | 'restoring'
  | 'ready'
  | 'unsupported'
  | 'error';

type OfflineMapContextValue = {
  packs: OfflineMapPack[];
  packCatalog: BushMeshMapPackCatalogEntry[];
  builtInPack: BushMeshMapPackCatalogEntry | null;
  bundledRegionIds: readonly string[];
  builtInError: string | null;
  browsingCamera: MapBrowsingCamera | null;
  setBrowsingCamera: (camera: MapBrowsingCamera) => void;
  packProgressById: Record<string, BushMeshMapPackProgress>;
  requiredTripPoints: MapCoordinate[];
  coverage: TripMapCoverage;
  mapPersistenceStatus: MapPersistenceStatus;
  mapPersistenceError: string | null;
  mapPackInstallSupported: boolean;
  installOrUpdatePack: (pack: OfflineMapPack) => void;
  registerMapPackManifest: (manifest: BushMeshMapPackManifestV1) => void;
  installMapPack: (packId: string) => Promise<void>;
  /** User-approved Android document picker; only a manifest hash is passed native. */
  importMapPack: (packId: string) => Promise<boolean>;
  mapPackImportSupported: boolean;
  cancelMapPackInstall: (packId: string) => Promise<boolean>;
  verifyMapPack: (packId: string) => Promise<boolean>;
  removePack: (id: string) => Promise<void>;
  setRequiredTripPoints: (points: MapCoordinate[]) => void;
  loadDemoHighCountryPack: () => void;
  clearMapState: () => void;
};

const OfflineMapContext = createContext<OfflineMapContextValue | null>(null);

function clonePack(pack: OfflineMapPack): OfflineMapPack {
  return {
    ...pack,
    bounds: {...pack.bounds},
  };
}

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim() !== ''
    ? error.message
    : fallback;
}

function errorCode(error: unknown): string | null {
  if (!error || typeof error !== 'object' || !('code' in error)) {
    return null;
  }
  const code = (error as {code?: unknown}).code;
  return typeof code === 'string' ? code : null;
}

export function OfflineMapProvider({
  children,
}: {
  children: React.ReactNode;
}): React.JSX.Element {
  const [packCatalog, setPackCatalog] = useState<BushMeshMapPackCatalogEntry[]>(
    [],
  );
  const [builtInPack, setBuiltInPack] = useState<BushMeshMapPackCatalogEntry | null>(null);
  const [bundledRegions, setBundledRegions] = useState<BushMeshMapPackManifestV1[]>([]);
  const [builtInError, setBuiltInError] = useState<string | null>(null);
  const [browsingCamera, setBrowsingCameraState] = useState<MapBrowsingCamera | null>(null);
  const setBrowsingCamera = useCallback((camera: MapBrowsingCamera) => {
    if (!isValidMapBrowsingCamera(camera)) return;
    setBrowsingCameraState(previous => previous?.zoom === camera.zoom && previous.center.latitude === camera.center.latitude && previous.center.longitude === camera.center.longitude ? previous : {center: {...camera.center}, zoom: camera.zoom});
  }, []);
  const bundledRegionIds = useMemo(() => bundledRegions.filter(region => packCatalog.some(entry => entry.manifest.id === region.id && entry.manifest.sha256 === region.sha256 && entry.manifest.version === region.version)).map(region => region.id), [bundledRegions, packCatalog]);
  const [packProgressById, setPackProgressById] = useState<
    Record<string, BushMeshMapPackProgress>
  >({});
  const [simulatedPacks, setSimulatedPacks] = useState<OfflineMapPack[]>([]);
  const [requiredTripPoints, setRequiredTripPointsState] = useState<
    MapCoordinate[]
  >([]);
  const [mapPersistenceStatus, setMapPersistenceStatus] =
    useState<MapPersistenceStatus>(() =>
      androidMapStatePersistence.isSupported() ? 'restoring' : 'unsupported',
    );
  const [mapPersistenceError, setMapPersistenceError] = useState<string | null>(
    null,
  );
  const persistenceReadyRef = useRef(!androidMapStatePersistence.isSupported());
  const writeChainRef = useRef<Promise<void>>(Promise.resolve());

  const mapPackInstallSupported = nativeMapPacks.isSupported();
  const mapPackImportSupported = nativeMapPacks.canImport();
  const packs = useMemo(
    () => [
      ...offlineMapPacksFromCatalog(packCatalog),
      ...simulatedPacks.map(clonePack),
    ],
    [packCatalog, simulatedPacks],
  );

  useEffect(() => {
    let active = true;
    if (typeof nativeMapPacks.provisionBundledMaps !== 'function') return;
    nativeMapPacks.provisionBundledMaps().then(result => {
      if (!active || !result) return;
      setBuiltInPack({manifest: result.manifest, artifact: result.artifact, installState: 'ready', lastError: null});
      setBundledRegions(result.regions);
    }).catch(error => {
      if (active) setBuiltInError(errorMessage(error, 'Built-in Australian map could not be verified.'));
    });
    return () => {active = false;};
  }, []);

  useEffect(() => {
    if (mapPersistenceStatus !== 'ready' || bundledRegions.length === 0) return;
    setPackCatalog(current => {
      const missing = bundledRegions.filter(region => !current.some(entry => entry.manifest.id === region.id));
      return missing.reduce(registerCatalogManifest, current);
    });
  }, [mapPersistenceStatus, bundledRegions, packCatalog]);

  useEffect(() => {
    if (!mapPackInstallSupported) {
      return;
    }

    return nativeMapPacks.subscribeProgress(progress => {
      setPackProgressById(current => ({
        ...current,
        [progress.packId]: progress,
      }));

      if (progress.state === 'cancelled') {
        setPackCatalog(current =>
          markMapPackNotInstalled(current, progress.packId),
        );
      }
    });
  }, [mapPackInstallSupported]);

  useEffect(() => {
    let active = true;

    const restore = async () => {
      if (!androidMapStatePersistence.isSupported()) {
        persistenceReadyRef.current = true;
        if (active) {
          setMapPersistenceStatus('unsupported');
          setMapPersistenceError(null);
        }
        return;
      }

      try {
        const persisted = await androidMapStatePersistence.load();
        if (persisted && active) {
          // An unsupported platform cannot substantiate a stored ready claim.
          // Keep manifests for later registration, but never expose old
          // metadata as verified offline map coverage without a native check.
          const checkedCatalog = await revalidateRestoredMapCatalog(
            persisted.catalog.filter(entry => entry.manifest.id !== BUILTIN_AUSTRALIA_ID),
            manifest =>
              mapPackInstallSupported
                ? nativeMapPacks.verify(manifest)
                : Promise.resolve(null),
          );
          if (!active) {
            return;
          }
          setPackCatalog(checkedCatalog);
          setBrowsingCameraState(current => current ?? persisted.browsingCamera ?? null);
          setSimulatedPacks(persisted.simulatedPacks.map(clonePack));
          setRequiredTripPointsState(
            persisted.requiredTripPoints.map(point => ({...point})),
          );
        }

        persistenceReadyRef.current = true;
        if (active) {
          setMapPersistenceStatus('ready');
          setMapPersistenceError(null);
        }
      } catch (restoreError) {
        const restoreMessage = errorMessage(
          restoreError,
          'Encrypted Bushmesh map metadata could not be restored.',
        );

        try {
          await androidMapStatePersistence.resetSecureStorage();
          persistenceReadyRef.current = true;
          if (active) {
            setPackCatalog([]);
            setPackProgressById({});
            setSimulatedPacks([]);
            setRequiredTripPointsState([]);
            setMapPersistenceStatus('ready');
            setMapPersistenceError(
              `The previous encrypted map metadata could not be authenticated and was discarded. Secure map storage was re-keyed. ${restoreMessage}`,
            );
          }
        } catch (resetError) {
          persistenceReadyRef.current = true;
          if (active) {
            setPackCatalog([]);
            setPackProgressById({});
            setSimulatedPacks([]);
            setRequiredTripPointsState([]);
            setMapPersistenceStatus('error');
            setMapPersistenceError(
              `Map restore failed (${restoreMessage}) and secure map storage could not be reinitialized: ${errorMessage(
                resetError,
                'unknown secure-storage failure',
              )}`,
            );
          }
        }
      }
    };

    restore().catch(() => undefined);
    return () => {
      active = false;
    };
  }, [mapPackInstallSupported]);

  useEffect(() => {
    if (
      mapPersistenceStatus !== 'ready' ||
      !androidMapStatePersistence.isSupported() ||
      !persistenceReadyRef.current
    ) {
      return;
    }

    const snapshot = createMapStateSnapshot(
      packCatalog,
      simulatedPacks,
      requiredTripPoints,
      Date.now(),
      browsingCamera ?? undefined,
    );
    writeChainRef.current = writeChainRef.current
      .then(async () => {
        if (
          snapshot.catalog.length === 0 &&
          snapshot.simulatedPacks.length === 0 &&
          snapshot.requiredTripPoints.length === 0 && !snapshot.browsingCamera
        ) {
          await androidMapStatePersistence.clear();
          return;
        }
        await androidMapStatePersistence.save(snapshot);
      })
      .catch(error => {
        setMapPersistenceError(
          errorMessage(
            error,
            'Encrypted Bushmesh map metadata could not be saved.',
          ),
        );
      });
  }, [
    packCatalog,
    simulatedPacks,
    requiredTripPoints,
    browsingCamera,
    mapPersistenceStatus,
  ]);

  const installOrUpdatePack = useCallback((pack: OfflineMapPack) => {
    if (pack.simulated !== true) {
      throw new Error(
        'Real Bushmesh map packs must be registered from an authenticated manifest.',
      );
    }

    setSimulatedPacks(current => {
      const withoutExisting = current.filter(item => item.id !== pack.id);
      return [clonePack(pack), ...withoutExisting];
    });
  }, []);

  const registerMapPackManifest = useCallback(
    (manifest: BushMeshMapPackManifestV1) => {
      if (manifest.id === BUILTIN_AUSTRALIA_ID || bundledRegions.some(region => region.id === manifest.id)) {
        throw new Error('This map ID is reserved for the app-bundled catalogue.');
      }
      setPackCatalog(current => registerCatalogManifest(current, manifest));
      setPackProgressById(current => {
        const next = {...current};
        delete next[manifest.id];
        return next;
      });
      setSimulatedPacks(current =>
        current.filter(pack => pack.id !== manifest.id),
      );
    },
    [bundledRegions],
  );

  const installMapPack = useCallback(
    async (packId: string): Promise<void> => {
      const entry = packCatalog.find(item => item.manifest.id === packId);
      if (!entry) {
        throw new Error(`Unknown Bushmesh map pack ${packId}.`);
      }
      if (entry.manifest.source.kind !== 'remote') {
        throw new Error('Imported map packs require the local import workflow.');
      }
      if (!mapPackInstallSupported) {
        throw new Error('Native Bushmesh map-pack installation is unavailable.');
      }

      setPackCatalog(current => markMapPackInstalling(current, packId));
      setPackProgressById(current => ({
        ...current,
        [packId]: {
          packId,
          downloadedBytes: 0,
          expectedBytes: entry.manifest.expectedBytes,
          fraction: 0,
          state: 'downloading',
        },
      }));

      try {
        const artifact = await nativeMapPacks.download(entry.manifest);
        setPackCatalog(current =>
          applyVerifiedMapPackArtifact(current, packId, artifact),
        );
        setMapPersistenceError(null);
      } catch (error) {
        if (errorCode(error) === 'BUSHMESH_MAP_PACK_CANCELLED') {
          setPackCatalog(current => markMapPackNotInstalled(current, packId));
        } else {
          const message = errorMessage(error, 'Map-pack installation failed.');
          setPackCatalog(current => markMapPackInvalid(current, packId, message));
        }
        throw error;
      }
    },
    [mapPackInstallSupported, packCatalog],
  );

  const importMapPack = useCallback(
    async (packId: string): Promise<boolean> => {
      const entry = packCatalog.find(item => item.manifest.id === packId);
      if (!entry) {
        throw new Error(`Unknown Bushmesh map pack ${packId}.`);
      }
      if (entry.manifest.source.kind !== 'import') {
        throw new Error('Local import requires a reviewed local-source manifest.');
      }
      if (!mapPackImportSupported) {
        throw new Error('Local archive import is unavailable in this Android build.');
      }
      setPackCatalog(current => markMapPackInstalling(current, packId));
      try {
        const artifact = await nativeMapPacks.importDocument(entry.manifest);
        if (artifact === null) {
          setPackCatalog(current => markMapPackNotInstalled(current, packId));
          return false;
        }
        setPackCatalog(current =>
          applyVerifiedMapPackArtifact(current, packId, artifact),
        );
        setMapPersistenceError(null);
        return true;
      } catch (error) {
        const message = errorMessage(error, 'Map-pack import failed.');
        setPackCatalog(current => markMapPackInvalid(current, packId, message));
        throw error;
      }
    },
    [mapPackImportSupported, packCatalog],
  );

  const cancelMapPackInstall = useCallback(
    async (packId: string): Promise<boolean> => {
      if (!mapPackInstallSupported) {
        return false;
      }

      const cancelled = await nativeMapPacks.cancel(packId);
      if (cancelled) {
        setPackCatalog(current => markMapPackNotInstalled(current, packId));
        setPackProgressById(current => ({
          ...current,
          [packId]: {
            packId,
            downloadedBytes: current[packId]?.downloadedBytes ?? 0,
            expectedBytes: current[packId]?.expectedBytes ?? null,
            fraction: current[packId]?.fraction ?? null,
            state: 'cancelled',
          },
        }));
      }
      return cancelled;
    },
    [mapPackInstallSupported],
  );

  const verifyMapPack = useCallback(
    async (packId: string): Promise<boolean> => {
      const entry = packCatalog.find(item => item.manifest.id === packId);
      if (!entry) {
        throw new Error(`Unknown Bushmesh map pack ${packId}.`);
      }
      if (!mapPackInstallSupported) {
        return false;
      }

      try {
        const artifact = await nativeMapPacks.verify(entry.manifest);
        if (artifact === null) {
          setPackCatalog(current => markMapPackNotInstalled(current, packId));
          return false;
        }
        setPackCatalog(current =>
          applyVerifiedMapPackArtifact(current, packId, artifact),
        );
        return true;
      } catch (error) {
        const message = errorMessage(error, 'Map-pack verification failed.');
        setPackCatalog(current => markMapPackInvalid(current, packId, message));
        throw error;
      }
    },
    [mapPackInstallSupported, packCatalog],
  );

  const removePack = useCallback(
    async (id: string): Promise<void> => {
      const isRealPack = packCatalog.some(entry => entry.manifest.id === id);
      if (isRealPack && mapPackInstallSupported) {
        await nativeMapPacks.remove(id);
      }
      setPackCatalog(current => removeMapPackCatalogEntry(current, id));
      setPackProgressById(current => {
        const next = {...current};
        delete next[id];
        return next;
      });
      setSimulatedPacks(current => current.filter(pack => pack.id !== id));
    },
    [mapPackInstallSupported, packCatalog],
  );

  const setRequiredTripPoints = useCallback((points: MapCoordinate[]) => {
    setRequiredTripPointsState(points.map(point => ({...point})));
  }, []);

  const loadDemoHighCountryPack = useCallback(() => {
    installOrUpdatePack({
      id: 'demo-victoria-high-country',
      name: 'Demo Victoria High Country',
      version: 'dev-1',
      bounds: {
        south: -38.5,
        west: 145.0,
        north: -35.8,
        east: 148.7,
      },
      state: 'ready',
      downloadedBytes: 250_000_000,
      totalBytes: 250_000_000,
      checksumVerified: true,
      simulated: true,
    });

    setRequiredTripPointsState([
      {latitude: -37.5628, longitude: 146.2504},
      {latitude: -37.3, longitude: 146.6},
      {latitude: -36.9, longitude: 147.1},
    ]);
  }, [installOrUpdatePack]);

  const clearMapState = useCallback(() => {
    const realPackIds = packCatalog.map(entry => entry.manifest.id);
    setPackCatalog([]);
    setBrowsingCameraState(null);
    setPackProgressById({});
    setSimulatedPacks([]);
    setRequiredTripPointsState([]);

    if (mapPackInstallSupported && realPackIds.length > 0) {
      Promise.all(realPackIds.map(id => nativeMapPacks.remove(id))).catch(error => {
        setMapPersistenceError(
          `Map metadata was cleared, but one or more local pack files could not be removed: ${errorMessage(
            error,
            'unknown removal failure',
          )}`,
        );
      });
    }
  }, [mapPackInstallSupported, packCatalog]);

  const coverage = useMemo(
    () => getTripMapCoverage(packs, requiredTripPoints),
    [packs, requiredTripPoints],
  );

  const value = useMemo<OfflineMapContextValue>(
    () => ({
      packs,
      packCatalog,
      builtInPack,
      bundledRegionIds,
      builtInError,
      browsingCamera,
      setBrowsingCamera,
      packProgressById,
      requiredTripPoints,
      coverage,
      mapPersistenceStatus,
      mapPersistenceError,
      mapPackInstallSupported,
      mapPackImportSupported,
      installOrUpdatePack,
      registerMapPackManifest,
      installMapPack,
      importMapPack,
      cancelMapPackInstall,
      verifyMapPack,
      removePack,
      setRequiredTripPoints,
      loadDemoHighCountryPack,
      clearMapState,
    }),
    [
      packs,
      packCatalog,
      builtInPack,
      bundledRegionIds,
      builtInError,
      browsingCamera,
      setBrowsingCamera,
      packProgressById,
      requiredTripPoints,
      coverage,
      mapPersistenceStatus,
      mapPersistenceError,
      mapPackInstallSupported,
      mapPackImportSupported,
      installOrUpdatePack,
      registerMapPackManifest,
      installMapPack,
      importMapPack,
      cancelMapPackInstall,
      verifyMapPack,
      removePack,
      setRequiredTripPoints,
      loadDemoHighCountryPack,
      clearMapState,
    ],
  );

  return (
    <OfflineMapContext.Provider value={value}>
      {children}
    </OfflineMapContext.Provider>
  );
}

export function useOfflineMaps(): OfflineMapContextValue {
  const context = useContext(OfflineMapContext);
  if (!context) {
    throw new Error('useOfflineMaps must be used inside OfflineMapProvider');
  }
  return context;
}
