import React, {useEffect, useState, useSyncExternalStore} from 'react';
import {NativeModules, StyleSheet, Text, TextInput, TouchableOpacity, View} from 'react-native';
import type {ConvoyMapFix, ConvoyMapOverlay} from '../../maps/convoyMapModel';
import type {MapCoordinate} from '../../maps/offlineMapPacks';
import {colors} from '../../theme/colors';
import {addWaypoint, directTo, freshGuidanceFix, mergeGpxImport, removeWaypoint, renameWaypoint} from './waypoints';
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
  const [importing, setImporting] = useState(false);
  const [importMessage, setImportMessage] = useState('');
  const picker = NativeModules.BushMeshGpxImport as {pickGpx?: () => Promise<string | null>} | undefined;
  const disabled = !snapshot.ready || snapshot.busy || importing;
  const importFile = async () => {
    if (disabled || !picker?.pickGpx) return;
    setImporting(true);
    setImportMessage('');
    try {
      const raw = await picker.pickGpx();
      if (raw !== null) {
        const saved = await waypointStore.change(s => mergeGpxImport(s, raw));
        setImportMessage(saved ? 'GPX references saved locally. Not road guidance.' : 'Import not committed. Check storage or capacity.');
      }
    } catch (error) {
      setImportMessage(error instanceof Error ? error.message : 'GPX import failed.');
    } finally {setImporting(false);}
  };
  return <View style={styles.panel}>
    <Text style={styles.label}>Saved waypoints</Text>
    {snapshot.ready && !snapshot.busy && snapshot.state.waypoints.length === 0 ? <Text style={styles.detail}>No saved waypoints</Text> : null}
    <Text style={styles.detail}>Pan the map to a location, then open Map options and save the map centre. No GPS or internet is needed to browse.</Text>
    <Text style={styles.detail}>Direct-to guidance is straight-line distance and true-north bearing, not a road route. Road routing is unavailable without a verified routable graph. Tracks may be closed, private or unsafe.</Text>
    {!!snapshot.error && <Text accessibilityLiveRegion="polite" style={styles.detail}>{snapshot.error}</Text>}
    {snapshot.busy && <Text style={styles.detail}>Saving locally…</Text>}
    {!!summary && <Text style={styles.label}>{summary}</Text>}
    <Button label="Import GPX waypoints and routes" disabled={disabled || !picker?.pickGpx} onPress={() => {importFile().catch(() => undefined);}} />
    {!!importMessage && <Text accessibilityLiveRegion="polite" style={styles.detail}>{importMessage}</Text>}
    <Text style={styles.detail}>Imported GPX routes are reference lines only. They are not verified road routes.</Text>
    {(snapshot.state.routes ?? []).map(r => <View key={r.id} style={styles.item}>
      <Text style={styles.label}>{r.name} · {r.points.length} reference points</Text>
      <Button label={(snapshot.state.selectedRouteId === r.id ? 'Hide ' : 'Show ') + r.name} disabled={disabled} onPress={() => {
        waypointStore.change(s => ({...s, selectedRouteId: s.selectedRouteId === r.id ? null : r.id})).catch(() => undefined);
      }} />
      <Button label={'Remove route ' + r.name} disabled={disabled} onPress={() => {
        waypointStore.change(s => ({...s, routes: s.routes?.filter(x => x.id !== r.id), selectedRouteId: s.selectedRouteId === r.id ? null : s.selectedRouteId})).catch(() => undefined);
      }} />
    </View>)}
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
  const route = snapshot.ready ? snapshot.state.routes?.find(r => r.id === snapshot.state.selectedRouteId) : undefined;
  if (route) overlays.push({id: 'imported:' + route.id, kind: 'imported-route', label: 'Imported reference: ' + route.name, points: route.points});
  return {overlays, summary: [summary, route ? 'Imported reference only: ' + route.name : ''].filter(Boolean).join(' · '), canSave: snapshot.ready && !snapshot.busy,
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
