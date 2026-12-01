import React, {useRef, useState} from 'react';
import {Alert, StyleSheet, Text, TouchableOpacity, View} from 'react-native';
import {useLocationSession} from '../../state/LocationSessionContext';
import {colors} from '../../theme/colors';

function Action({label, disabled, onPress}: {label: string; disabled: boolean; onPress: () => void}) {
  return <TouchableOpacity accessibilityRole="button" accessibilityLabel={label} accessibilityState={{disabled}}
    disabled={disabled} onPress={onPress} style={[styles.button, disabled && styles.disabled]}>
    <Text style={styles.label}>{label}</Text>
  </TouchableOpacity>;
}

/** Reuses the application-wide GPS owner, encrypted breadcrumb recorder and
 * Android GPX export. No second GPS subscription or parallel recorder. */
export function ConvoyTripPanel() {
  const session = useLocationSession();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [message, setMessage] = useState('');
  const active = session.status === 'tracking' || session.status === 'tracking-no-link';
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
    <Text style={styles.label}>Local GPS trail</Text>
    <Text style={styles.detail}>{session.nativeSource && active ? 'Native GPS active' : active ? 'Non-native location session active (not genuine GPS)' : 'GPS tracking stopped or unavailable'}</Text>
    <Text style={styles.label}>{session.trackPoints.length} retained samples · {(session.trackDistanceMeters / 1000).toFixed(2)} km estimated recorded distance</Text>
    <Text style={styles.detail}>Storage: {session.trackPersistenceStatus}{session.trackPersistenceError ? ' · ' + session.trackPersistenceError : ''}</Text>
    {!!session.lastError && <Text style={styles.detail}>{session.lastError}</Text>}
    <Text style={styles.detail}>The shared recorder retains a rolling 2,000 samples and may contain earlier simulation or GPS sessions. GPS gaps, jitter and stops can affect distance. Export before clearing or starting a new trip.</Text>
    <Action label="Start native GPS and trail" disabled={busy || !session.nativeGpsSupported || active || session.trackPersistenceStatus !== 'ready'}
      onPress={() => {run(session.startNativeGps).catch(() => undefined);}} />
    <Action label="Stop shared GPS tracking" disabled={busy || (!active && !session.providerLabel)} onPress={session.stop} />
    <Action label="Export retained trail GPX" disabled={busy || !session.trackExportSupported || session.trackPoints.length === 0}
      onPress={() => {run(async () => {
        const result = await session.exportTrackGpx();
        setMessage(result.displayName + ' saved to ' + result.location + '.');
      }).catch(() => undefined);}} />
    <Action label="Clear retained trail" disabled={busy || active || !!session.providerLabel || session.trackPersistenceStatus !== 'ready' || session.trackPoints.length === 0}
      onPress={() => Alert.alert('Clear saved trail?', 'This removes the current local breadcrumb history. Export GPX first if you want to keep it.', [
        {text: 'Cancel', style: 'cancel'}, {text: 'Clear trail', style: 'destructive', onPress: session.clearTrack},
      ])} />
    {!!message && <Text accessibilityLiveRegion="polite" style={styles.detail}>{message}</Text>}
  </View>;
}

const styles = StyleSheet.create({
  panel: {gap: 10, marginTop: 16},
  button: {padding: 12, minHeight: 48, borderColor: colors.border, borderWidth: 1, borderRadius: 9},
  disabled: {opacity: 0.5},
  label: {color: colors.textPrimary, fontSize: 15, fontWeight: '700'},
  detail: {color: colors.textSecondary, fontSize: 13},
});
