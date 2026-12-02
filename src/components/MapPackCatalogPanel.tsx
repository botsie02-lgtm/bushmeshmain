import React, {useMemo, useState} from 'react';
import {StyleSheet, Text, TouchableOpacity, View} from 'react-native';

import {BushMeshMapPackCatalogEntry} from '../maps/mapPackCatalog';
import {TrustedMapPackProvisioner} from './TrustedMapPackProvisioner';
import {BushMeshMapPackProgress} from '../native/NativeMapPacks';
import {useOfflineMaps} from '../state/OfflineMapContext';
import {colors} from '../theme/colors';

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
  }
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(0)} MB`;
  }
  if (bytes >= 1024) {
    return `${(bytes / 1024).toFixed(0)} KB`;
  }
  return `${Math.round(bytes)} B`;
}

function installLabel(
  entry: BushMeshMapPackCatalogEntry,
  progress: BushMeshMapPackProgress | undefined,
): string {
  if (entry.installState === 'invalid' && /^unsupported:/i.test(entry.lastError ?? '')) {
    return 'UNSUPPORTED';
  }
  if (progress?.state === 'verifying') {
    return 'VERIFYING';
  }
  if (progress?.state === 'cancelled') {
    return 'CANCELLED';
  }
  if (progress?.state === 'failed') {
    return 'FAILED';
  }

  switch (entry.installState) {
    case 'ready':
      return 'INSTALLED · VERIFIED';
    case 'installing':
      return 'INSTALLING';
    case 'invalid':
      return 'INVALID';
    case 'not-installed':
    default:
      return 'NOT INSTALLED';
  }
}

function progressText(
  progress: BushMeshMapPackProgress | undefined,
): string | null {
  if (!progress) {
    return null;
  }

  if (progress.state === 'verifying') {
    return `Verifying SHA-256 · ${formatBytes(progress.downloadedBytes)}`;
  }
  if (progress.state === 'ready') {
    return `Verified · ${formatBytes(progress.downloadedBytes)}`;
  }
  if (progress.state === 'cancelled') {
    return 'Download cancelled. Partial data was discarded.';
  }
  if (progress.state === 'failed') {
    return 'Download failed. Partial data was discarded.';
  }

  const percent =
    progress.fraction === null
      ? null
      : Math.max(0, Math.min(100, Math.round(progress.fraction * 100)));
  const downloaded = formatBytes(progress.downloadedBytes);
  const total =
    progress.expectedBytes === null ? null : formatBytes(progress.expectedBytes);

  return `${percent === null ? 'Downloading' : `${percent}%`} · ${downloaded}${
    total ? ` / ${total}` : ''
  }`;
}

export function MapPackCatalogPanel(): React.JSX.Element {
  const {
    packCatalog,
    builtInPack,
    bundledRegionIds = [],
    builtInError,
    packProgressById,
    mapPersistenceStatus,
    mapPersistenceError,
    mapPackInstallSupported,
    mapPackImportSupported,
    installMapPack,
    importMapPack,
    cancelMapPackInstall,
    verifyMapPack,
    removePack,
  } = useOfflineMaps();
  const [busyPackId, setBusyPackId] = useState<string | null>(null);
  const [pendingRemovalId, setPendingRemovalId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [advanced, setAdvanced] = useState(false);

  const readyCount = useMemo(
    () => packCatalog.filter(entry => entry.installState === 'ready').length,
    [packCatalog],
  );

  const runInstall = async (packId: string) => {
    setBusyPackId(packId);
    setPendingRemovalId(null);
    setMessage(null);
    try {
      await installMapPack(packId);
      setMessage('Map pack downloaded and SHA-256 verified.');
    } catch (error) {
      const text = error instanceof Error ? error.message : 'Map-pack installation failed.';
      if (/cancelled/i.test(text)) {
        setMessage('Map-pack download cancelled. Partial data was discarded.');
      } else {
        setMessage(text);
      }
    } finally {
      setBusyPackId(null);
    }
  };

  const runImport = async (packId: string) => {
    setBusyPackId(packId);
    setPendingRemovalId(null);
    setMessage(null);
    try {
      const imported = await importMapPack(packId);
      setMessage(imported
        ? 'Local raster archive copied to private storage and SHA-256 verified.'
        : 'Document selection cancelled; no new archive installed.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Local map-pack import failed.');
    } finally {
      setBusyPackId(null);
    }
  };

  const runCancel = async (packId: string) => {
    setMessage(null);
    try {
      const cancelled = await cancelMapPackInstall(packId);
      setMessage(
        cancelled
          ? 'Cancelling map-pack download…'
          : 'No active download was found for this map pack.',
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Map-pack cancellation failed.');
    }
  };

  const runVerify = async (packId: string) => {
    setBusyPackId(packId);
    setPendingRemovalId(null);
    setMessage(null);
    try {
      const verified = await verifyMapPack(packId);
      setMessage(
        verified
          ? 'Installed map pack matches its manifest.'
          : 'Installed map pack is missing or no longer matches its manifest.',
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Map-pack verification failed.');
    } finally {
      setBusyPackId(null);
    }
  };

  const runRemove = async (packId: string) => {
    if (pendingRemovalId !== packId) {
      setPendingRemovalId(packId);
      setMessage('Tap REMOVE again to delete this pack from app-private storage.');
      return;
    }

    setBusyPackId(packId);
    setMessage(null);
    try {
      await removePack(packId);
      setPendingRemovalId(null);
      setMessage('Map pack removed.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Map-pack removal failed.');
    } finally {
      setBusyPackId(null);
    }
  };

  const persistenceLabel =
    mapPersistenceStatus === 'ready'
      ? 'ENCRYPTED CATALOG'
      : mapPersistenceStatus === 'restoring'
        ? 'RESTORING'
        : mapPersistenceStatus === 'unsupported'
          ? 'MEMORY ONLY'
          : 'STORAGE ERROR';

  return (
    <View style={styles.panel}>
      <View style={styles.headerRow}>
        <View style={styles.headerCopy}>
          <Text style={styles.eyebrow}>OFFLINE MAP PACKS</Text>
          <Text style={styles.title}>Manage offline maps</Text>
          <Text style={styles.meta}>
            {readyCount} installed regions · {packCatalog.length - readyCount} available to install
          </Text>
        </View>
        <View
          style={[
            styles.nativePill,
            mapPackInstallSupported ? styles.nativeReady : styles.nativeUnavailable,
          ]}>
          <Text style={styles.nativePillText}>
            {mapPackInstallSupported ? 'NATIVE INSTALLER' : 'INSTALLER UNAVAILABLE'}
          </Text>
        </View>
      </View>

      <Text style={styles.explainer}>
        Australia is included. Import detailed regions before travelling. Installed maps work without internet. Choose the active map or automatic selection in Map & display.
      </Text>

      {mapPersistenceError ? (
        <Text style={styles.warning}>{mapPersistenceError}</Text>
      ) : null}
      {message ? <Text style={styles.message}>{message}</Text> : null}

      <View style={styles.packCard}>
        <Text style={styles.packName}>Australia · built-in overview</Text>
        <Text style={styles.packDetail}>{builtInPack ? 'Included with app · verified · ' + formatBytes(builtInPack.manifest.expectedBytes) : 'Checking bundled archive…'}</Text>
        <Text style={styles.packDetail}>{builtInPack?.manifest.attribution ?? 'Natural Earth · public domain'}</Text>
        {builtInError ? <Text style={styles.packError}>{builtInError}</Text> : null}
        <Text style={styles.packDetail}>Always retained. Overview roads only; install detailed regions for local navigation.</Text>
      </View>
      <Text style={styles.explainer}>Optional installed storage: {formatBytes(packCatalog.reduce((sum, entry) => sum + (entry.artifact?.bytes ?? 0), 0))}. Field-test regions use verified local file import; no permanent download host configured.</Text>
      <TouchableOpacity accessibilityRole="button" style={{minHeight: 48, justifyContent: 'center'}} onPress={() => setAdvanced(v => !v)}><Text style={styles.packName}>{advanced ? 'Hide advanced map options' : 'Advanced map options'}</Text></TouchableOpacity>
      {advanced && <><Text style={styles.packDetail}>Storage: {persistenceLabel}. Imports are checked against the approved byte length and SHA-256.</Text><TrustedMapPackProvisioner /></>}

      {packCatalog.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyTitle}>No real pack manifests registered</Text>
          <Text style={styles.emptyText}>
            The demo coverage pack is intentionally excluded from this catalog.
            Use Advanced map options to register a locally generated,
            independently reviewed archive manifest. Built-in Australia is managed separately.
          </Text>
        </View>
      ) : (
        [...packCatalog].sort((a, b) => Number(b.installState === 'ready') - Number(a.installState === 'ready')).map(entry => {
          const manifest = entry.manifest;
          const progress = packProgressById[manifest.id];
          const nativeInstalling =
            entry.installState === 'installing' ||
            progress?.state === 'downloading' ||
            progress?.state === 'verifying';
          const localBusy = busyPackId === manifest.id && !nativeInstalling;
          const busy = localBusy || nativeInstalling;
          const remote = manifest.source.kind === 'remote';
          const canImport =
            !remote &&
            mapPackImportSupported &&
            entry.installState !== 'ready' &&
            !nativeInstalling;
          const canInstall =
            remote &&
            mapPackInstallSupported &&
            entry.installState !== 'ready' &&
            !nativeInstalling;
          const removing = pendingRemovalId === manifest.id;
          const progressLabel = progressText(progress);
          const percent = progress?.fraction == null
            ? null
            : Math.max(0, Math.min(1, progress.fraction));

          return (
            <View key={manifest.id} style={styles.packCard}>
              <View style={styles.packTopRow}>
                <View style={styles.packCopy}>
                  <Text style={styles.packName}>{manifest.name}</Text>
                  <Text style={styles.packDetail}>
                    {manifest.format.toUpperCase()} · z{manifest.minZoom}–{manifest.maxZoom} ·{' '}
                    {formatBytes(manifest.expectedBytes)}
                  </Text>
                  <Text style={styles.packDetail}>
                    v{manifest.version} · {bundledRegionIds.includes(manifest.id) ? 'APP-BUNDLED CATALOGUE · FILE IMPORT' : manifest.source.kind === 'remote' ? 'HTTPS · OPERATOR REVIEWED' : 'USER IMPORT'}
                  </Text>
                </View>
                <Text
                  style={
                    entry.installState === 'ready'
                      ? styles.statusReady
                      : entry.installState === 'invalid' || progress?.state === 'failed'
                        ? styles.statusInvalid
                        : styles.statusPending
                  }>
                  {installLabel(entry, progress)}
                </Text>
              </View>

              {manifest.attribution ? <Text style={styles.packDetail}>{manifest.attribution}</Text> : null}
              {progressLabel ? (
                <View style={styles.progressBlock}>
                  <Text style={styles.progressText}>{progressLabel}</Text>
                  {percent !== null && nativeInstalling ? (
                    <View style={styles.progressTrack}>
                      <View
                        style={[
                          styles.progressFill,
                          {width: `${Math.round(percent * 100)}%`},
                        ]}
                      />
                    </View>
                  ) : null}
                </View>
              ) : null}

              {!remote && !mapPackImportSupported ? (
                <Text style={styles.packError}>UNSUPPORTED: this Android build has no document import bridge.</Text>
              ) : null}
              {entry.lastError ? (
                <Text style={styles.packError}>{entry.lastError}</Text>
              ) : null}

              <View style={styles.actions}>
                {nativeInstalling ? (
                  <TouchableOpacity
                    style={styles.actionDanger}
                    onPress={() => {
                      runCancel(manifest.id).catch(() => undefined);
                    }}>
                    <Text style={styles.actionDangerText}>CANCEL</Text>
                  </TouchableOpacity>
                ) : null}

                {canImport ? (
                  <TouchableOpacity
                    accessibilityRole="button"
                    style={[styles.actionPrimary, localBusy && styles.disabled]}
                    disabled={localBusy}
                    onPress={() => { runImport(manifest.id).catch(() => undefined); }}>
                    <Text style={styles.actionPrimaryText}>IMPORT FILE</Text>
                  </TouchableOpacity>
                ) : null}

                {canInstall ? (
                  <TouchableOpacity
                    style={[styles.actionPrimary, localBusy && styles.disabled]}
                    disabled={localBusy}
                    onPress={() => {
                      runInstall(manifest.id).catch(() => undefined);
                    }}>
                    <Text style={styles.actionPrimaryText}>
                      {entry.installState === 'invalid' ? 'RETRY' : 'DOWNLOAD'}
                    </Text>
                  </TouchableOpacity>
                ) : null}

                {entry.installState !== 'installing' ? (
                  <TouchableOpacity
                    style={[styles.actionSecondary, busy && styles.disabled]}
                    disabled={busy}
                    onPress={() => {
                      runVerify(manifest.id).catch(() => undefined);
                    }}>
                    <Text style={styles.actionSecondaryText}>VERIFY</Text>
                  </TouchableOpacity>
                ) : null}

                {(entry.artifact !== null || entry.installState === 'ready') &&
                !nativeInstalling ? (
                  <TouchableOpacity
                    style={[styles.actionDanger, localBusy && styles.disabled]}
                    disabled={localBusy}
                    onPress={() => {
                      runRemove(manifest.id).catch(() => undefined);
                    }}>
                    <Text style={styles.actionDangerText}>
                      {removing ? 'CONFIRM REMOVE' : 'REMOVE'}
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            </View>
          );
        })
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 18,
    padding: 14,
    marginBottom: 18,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
  },
  headerCopy: {flex: 1},
  eyebrow: {color: colors.accent, fontSize: 9, fontWeight: '900', letterSpacing: 1},
  title: {color: colors.textPrimary, fontSize: 17, fontWeight: '900', marginTop: 3},
  meta: {color: colors.textMuted, fontSize: 9, fontWeight: '800', marginTop: 4},
  nativePill: {
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  nativeReady: {borderColor: colors.success},
  nativeUnavailable: {borderColor: colors.warning},
  nativePillText: {color: colors.textSecondary, fontSize: 7, fontWeight: '900'},
  explainer: {color: colors.textSecondary, fontSize: 11, lineHeight: 16, marginTop: 10},
  warning: {color: colors.warning, fontSize: 10, lineHeight: 15, marginTop: 8},
  message: {color: colors.accent, fontSize: 10, lineHeight: 15, marginTop: 8},
  emptyBox: {
    backgroundColor: colors.surfaceSoft,
    borderRadius: 12,
    padding: 12,
    marginTop: 12,
  },
  emptyTitle: {color: colors.textPrimary, fontSize: 12, fontWeight: '900'},
  emptyText: {color: colors.textSecondary, fontSize: 10, lineHeight: 15, marginTop: 4},
  packCard: {
    backgroundColor: colors.surfaceSoft,
    borderRadius: 14,
    padding: 12,
    marginTop: 10,
  },
  packTopRow: {flexDirection: 'row', gap: 10, alignItems: 'flex-start'},
  packCopy: {flex: 1},
  packName: {color: colors.textPrimary, fontSize: 13, fontWeight: '900'},
  packDetail: {color: colors.textMuted, fontSize: 9, marginTop: 3},
  statusReady: {color: colors.success, fontSize: 8, fontWeight: '900'},
  statusPending: {color: colors.warning, fontSize: 8, fontWeight: '900'},
  statusInvalid: {color: colors.danger, fontSize: 8, fontWeight: '900'},
  progressBlock: {marginTop: 9},
  progressText: {color: colors.textSecondary, fontSize: 9, fontWeight: '800'},
  progressTrack: {
    height: 5,
    backgroundColor: colors.background,
    borderRadius: 999,
    overflow: 'hidden',
    marginTop: 6,
  },
  progressFill: {
    height: '100%',
    backgroundColor: colors.accent,
    borderRadius: 999,
  },
  packError: {color: colors.danger, fontSize: 9, lineHeight: 14, marginTop: 7},
  actions: {flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10},
  actionPrimary: {
    borderRadius: 10,
    backgroundColor: colors.accent,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  actionPrimaryText: {color: colors.background, fontSize: 8, fontWeight: '900'},
  actionSecondary: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  actionSecondaryText: {color: colors.textPrimary, fontSize: 8, fontWeight: '900'},
  actionDanger: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.danger,
    paddingHorizontal: 11,
    paddingVertical: 8,
  },
  actionDangerText: {color: colors.danger, fontSize: 8, fontWeight: '900'},
  disabled: {opacity: 0.45},
});
