import React, {useEffect, useRef, useState, useSyncExternalStore} from 'react';
import {Alert, StyleSheet, Text, TextInput, TouchableOpacity, View} from 'react-native';
import {useLocationSession} from '../../state/LocationSessionContext';
import {nativeFileExport} from '../../native/NativeFileExport';
import {buildBushMeshTrackGpx, defaultBushMeshGpxFilename} from '../../location/gpx';
import {colors} from '../../theme/colors';
import {MAX_TRIPS, MAX_TRIP_POINTS, tripDistance, tripStore} from './tripStore';

function Action({label, disabled, onPress}: {label: string; disabled: boolean; onPress: () => void}) {
  return <TouchableOpacity accessibilityRole="button" accessibilityLabel={label} accessibilityState={{disabled}}
    disabled={disabled} onPress={onPress} style={[styles.button, disabled && styles.disabled]}>
    <Text style={styles.label}>{label}</Text>
  </TouchableOpacity>;
}

/** Trip consent and storage are separate from the shared GPS lifecycle.
 * Only LocationSession's native-source callback records samples. */
export function ConvoyTripPanel() {
  const session = useLocationSession();
  const snapshot = useSyncExternalStore(tripStore.subscribe, tripStore.getSnapshot);
  useEffect(() => {tripStore.initialize().catch(() => undefined);}, []);
  const {archive} = snapshot;
  const selected = archive.trips.find(t => t.id === archive.selectedId);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [message, setMessage] = useState('');
  const active = session.nativeSource && (session.status === 'tracking' || session.status === 'tracking-no-link');
  const disabled = busy || snapshot.busy || !snapshot.ready;
  const run = async (task: () => Promise<void>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setMessage('');
    try {await task();} catch (error) {
      setMessage(error instanceof Error ? error.message : 'Trip operation failed.');
    } finally {busyRef.current = false; setBusy(false);}
  };
  return <View style={styles.panel}>
    <Text style={styles.label}>Saved native GPS trips</Text>
    <Text style={styles.detail}>{active ? 'Shared native GPS active' : 'Waiting for shared native GPS'}</Text>
    <Text style={styles.detail}>Legacy and simulated breadcrumbs are not included. Starting recording does not transmit locations. Stopping recording leaves shared GPS running.</Text>
    <Text style={styles.detail}>{archive.trips.length}/{MAX_TRIPS} trips · {archive.trips.reduce((n,t) => n + t.points.length, 0)}/{MAX_TRIP_POINTS} samples · {snapshot.ready ? 'Protected storage ready' : 'Storage not ready'}</Text>
    {!!snapshot.error && <Text style={styles.detail} accessibilityLiveRegion="polite">{snapshot.error}</Text>}
    {!!session.lastError && <Text style={styles.detail}>{session.lastError}</Text>}
    <Action label="Enable shared GPS" disabled={busy || !session.nativeGpsSupported || session.status !== 'stopped'}
      onPress={() => {run(session.startNativeGps).catch(() => undefined);}} />
    {archive.activeId ? <>
      <Text style={styles.label}>Recording · {archive.trips.find(t => t.id === archive.activeId)?.name}</Text>
      <Action label="Stop trip recording (keep GPS)" disabled={disabled} onPress={() => {tripStore.stop().catch(() => undefined);}} />
    </> : <>
      <TextInput accessibilityLabel="Trip name" placeholder="Trip name" placeholderTextColor={colors.textSecondary}
        value={name} onChangeText={setName} maxLength={80} style={styles.input} />
      <Action label="Start new named trip" disabled={disabled || !active || !name.trim()}
        onPress={() => {tripStore.start(name).then(ok => {if (ok) setName('');}).catch(() => undefined);}} />
    </>}
    {archive.trips.map(t => <Action key={t.id} label={(t.id === archive.selectedId ? 'Selected: ' : 'View: ') + t.name}
      disabled={disabled} onPress={() => {tripStore.select(t.id).catch(() => undefined);}} />)}
    {selected && <>
      <Text style={styles.label}>{selected.name} · {selected.points.length} samples · {(tripDistance(selected) / 1000).toFixed(2)} km estimated recorded distance</Text>
      <Text style={styles.detail}>Only committed samples are shown and exported. Gaps are separated; GPS jitter and sample spacing affect distance.</Text>
      <Action label="Export selected trip GPX" disabled={disabled || !session.trackExportSupported || !selected.points.length}
        onPress={() => {run(async () => {
          const result = await nativeFileExport.saveGpx(defaultBushMeshGpxFilename(selected.startedAtMs),
            buildBushMeshTrackGpx(selected.points, {name: selected.name, description: 'Native GPS samples; estimated distance, not road navigation'}));
          setMessage(result.displayName + ' saved to ' + result.location + '.');
        }).catch(() => undefined);}} />
      <Action label="Remove selected trip" disabled={disabled || archive.activeId === selected.id}
        onPress={() => Alert.alert('Remove saved trip?', 'Export first to retain a copy.', [{text: 'Cancel', style: 'cancel'},
          {text: 'Remove', style: 'destructive', onPress: () => {tripStore.remove(selected.id).catch(() => undefined);}}])} />
    </>}
    {!!message && <Text accessibilityLiveRegion="polite" style={styles.detail}>{message}</Text>}
  </View>;
}

const styles = StyleSheet.create({
  panel: {gap: 10, marginTop: 16},
  button: {padding: 12, minHeight: 48, borderColor: colors.border, borderWidth: 1, borderRadius: 9},
  disabled: {opacity: 0.5},
  label: {color: colors.textPrimary, fontSize: 15, fontWeight: '700'},
  detail: {color: colors.textSecondary, fontSize: 13},
  input: {color: colors.textPrimary, borderColor: colors.border, borderWidth: 1, padding: 10, minHeight: 48},
});
