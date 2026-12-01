import React, {useEffect, useState, useSyncExternalStore} from 'react';
import {StyleSheet, Text, TextInput, TouchableOpacity, View} from 'react-native';
import type {ConvoyMapFix, ConvoyMapOverlay} from '../../maps/convoyMapModel';
import type {MapCoordinate} from '../../maps/offlineMapPacks';
import {colors} from '../../theme/colors';
import {addWaypoint, directTo, freshGuidanceFix, removeWaypoint, renameWaypoint} from './waypoints';
import {waypointStore, type WaypointSnapshot} from './waypointStore';

function Button({label, disabled, onPress}: {label: string; disabled: boolean; onPress: () => void}) {
  return <TouchableOpacity accessibilityRole="button" accessibilityLabel={label} accessibilityState={{disabled}}
    disabled={disabled} onPress={onPress} style={[styles.button, disabled && styles.disabled]}>
    <Text style={styles.label}>{label}</Text>
  </TouchableOpacity>;
}

function WaypointPanel({snapshot, summary}: {snapshot: WaypointSnapshot; summary: string}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState('');
  const disabled = !snapshot.ready || snapshot.busy;
  return <View style={styles.panel}>
    <Text style={styles.label}>Saved waypoints</Text>
    <Text style={styles.detail}>Pan the map to a location, then open Map options and save the map centre. No GPS or internet is needed to browse.</Text>
    <Text style={styles.detail}>Direct-to guidance is straight-line distance and true-north bearing, not a road route. Road routing is unavailable without a verified routable graph. Tracks may be closed, private or unsafe.</Text>
    {!!snapshot.error && <Text accessibilityLiveRegion="polite" style={styles.detail}>{snapshot.error}</Text>}
    {snapshot.busy && <Text style={styles.detail}>Saving locally…</Text>}
    {!!summary && <Text style={styles.label}>{summary}</Text>}
    {snapshot.state.destinationId !== null && <Button label="Stop direct-to guidance" disabled={disabled}
      onPress={() => {waypointStore.change(s => ({...s, destinationId: null})).catch(() => undefined);}} />}
    {snapshot.state.waypoints.map(p => <View key={p.id} style={styles.item}>
      <Text style={styles.label}>{p.name}{snapshot.state.destinationId === p.id ? ' · Destination' : ''}</Text>
      <Text style={styles.detail}>{p.latitude.toFixed(5)}, {p.longitude.toFixed(5)}</Text>
      {editing === p.id ? <>
        <TextInput accessibilityLabel="Waypoint name" value={name} onChangeText={setName} maxLength={80}
          style={styles.input} editable={!disabled} />
        <Button label="Save waypoint name" disabled={disabled || !name.trim()} onPress={() => {
          waypointStore.change(s => renameWaypoint(s, p.id, name)).then(ok => {if (ok) setEditing(null);}).catch(() => undefined);
        }} />
        <Button label="Cancel rename" disabled={false} onPress={() => setEditing(null)} />
      </> : <Button label={'Rename ' + p.name} disabled={disabled} onPress={() => {setEditing(p.id); setName(p.name);}} />}
      <Button label={'Direct to ' + p.name} disabled={disabled} onPress={() => {
        waypointStore.change(s => ({...s, destinationId: p.id})).catch(() => undefined);
      }} />
      <Button label={'Remove ' + p.name} disabled={disabled} onPress={() => {
        waypointStore.change(s => removeWaypoint(s, p.id)).then(ok => {if (ok && editing === p.id) setEditing(null);}).catch(() => undefined);
      }} />
    </View>)}
  </View>;
}

export function useConvoyWaypoints(fix: ConvoyMapFix | null, nowMs?: number) {
  const snapshot = useSyncExternalStore(waypointStore.subscribe, waypointStore.getSnapshot);
  const [clock, setClock] = useState(Date.now);
  useEffect(() => {waypointStore.initialize().catch(() => undefined);}, []);
  const target = snapshot.ready ? snapshot.state.waypoints.find(p => p.id === snapshot.state.destinationId) : undefined;
  useEffect(() => {
    if (!target || nowMs !== undefined) return;
    setClock(Date.now());
    const timer = setInterval(() => setClock(Date.now()), 3000);
    return () => clearInterval(timer);
  }, [target, nowMs]);
  const currentTime = nowMs ?? Math.max(clock, Date.now());
  const guide = target && freshGuidanceFix(fix, currentTime) ? directTo(fix, target) : null;
  const summary = target ? 'Direct to ' + target.name + ' · ' + (guide
    ? (guide.distanceMeters >= 1000 ? (guide.distanceMeters / 1000).toFixed(1) + ' km' : Math.round(guide.distanceMeters) + ' m') +
      ' straight line · ' + (guide.bearingDegrees === null ? 'Bearing unavailable' : (Math.round(guide.bearingDegrees) % 360) + '° true')
    : 'Waiting for fresh, accurate GPS') : '';
  const overlays: ConvoyMapOverlay[] = snapshot.ready ? snapshot.state.waypoints.map(p => ({
    id: 'local-nav:' + p.id, kind: 'waypoint', label: p.name, points: [{latitude: p.latitude, longitude: p.longitude}],
  })) : [];
  return {overlays, summary, canSave: snapshot.ready && !snapshot.busy,
    save: (coordinate: MapCoordinate) => waypointStore.change(s => addWaypoint(s, coordinate)),
    panel: <WaypointPanel snapshot={snapshot} summary={summary} />};
}

const styles = StyleSheet.create({
  panel: {gap: 10},
  item: {padding: 12, borderColor: colors.border, borderWidth: 1, borderRadius: 9, gap: 6},
  button: {padding: 12, minHeight: 48, borderColor: colors.border, borderWidth: 1, borderRadius: 9},
  disabled: {opacity: 0.5},
  label: {color: colors.textPrimary, fontSize: 15, fontWeight: '700'},
  detail: {color: colors.textSecondary, fontSize: 13},
  input: {color: colors.textPrimary, borderColor: colors.border, borderWidth: 1, padding: 10, minHeight: 48},
});
