import React, {useRef, useState} from 'react';
import {Text, TouchableOpacity, View} from 'react-native';
import {appRadioConnectionService} from '../radio/AppRadioConnectionService';
import {correlateNodeGpsReports, serializeNodeGpsReports, type NodeGpsDiagnosticReport} from '../device/gps/nodeGpsDiagnostics';
import {useLocationSession} from '../state/LocationSessionContext';
import type {NodeGpsProbe} from '../meshcore/meshcoreGpsDiagnostics';
import {nativeFileExport} from '../native/NativeFileExport';
import {colors} from '../theme/colors';
import {NODE_NAVIGATION_ENABLED, AUTOMATIC_NODE_PREFERENCE_ENABLED, NODE_POSITION_SHARING_ENABLED} from '../location/positionSourceContracts';

export function NodeGpsDiagnosticsPanel(): React.JSX.Element {
  const session = useLocationSession();
  const phone = useRef(session.selectedPosition?.live ?? null);
  phone.current = session.selectedPosition?.live ?? null;
  const [reports, setReports] = useState<NodeGpsDiagnosticReport[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const inFlight = useRef(false);
  const read = async (probe: NodeGpsProbe) => {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); setMessage('');
    try {
      const report = await appRadioConnectionService.readNodeGpsDiagnostic(probe, () => phone.current);
      setReports(old => [...old.slice(-23), report]);
    } catch {setMessage('Diagnostic could not complete. No position was enabled.');}
    finally {inFlight.current = false; setBusy(false);}
  };
  const buttons: Array<[NodeGpsProbe, string]> = [
    ['settings', 'Read GPS settings'],
    ['self-telemetry', 'Read local GPS telemetry'],
    ['gps-diag', 'Read receiver diagnostics'],
  ];
  const last = reports[reports.length - 1];
  const correlations = correlateNodeGpsReports(reports);
  const latestCorrelation = correlations[correlations.length - 1];
  return <View testID="node-gps-diagnostic-panel" style={{gap: 8, padding: 12, borderWidth: 1, borderColor: colors.border, borderRadius: 12}}>
    <Text style={{fontWeight: 'bold', color: colors.textPrimary}}>Vehicle node GPS — diagnostics only</Text>
    <Text style={{color: colors.textSecondary}}>Connect using Android-owned Radio. Each button makes one local read-only probe when Radio is idle. No polling, firmware writes, remote telemetry or node navigation. Phone GPS remains the navigation source.</Text>
    <Text style={{color: colors.textSecondary}}>Node navigation: {NODE_NAVIGATION_ENABLED ? 'Enabled' : 'Disabled'}</Text>
    <Text style={{color: colors.textSecondary}}>Automatic node preference: {AUTOMATIC_NODE_PREFERENCE_ENABLED ? 'Enabled' : 'Disabled'}</Text>
    <Text style={{color: colors.textSecondary}}>Node position sharing: {NODE_POSITION_SHARING_ENABLED ? 'Enabled' : 'Disabled'}</Text>
    <Text style={{color: colors.textSecondary}}>Separate diagnostic installation: stop Radio in other BushMesh apps before connecting. Radio selection and permissions are separate; do not recreate or change channels for GPS diagnostics.</Text>
    {buttons.map(([probe, label]) => <TouchableOpacity key={probe} testID={"node-gps-probe-" + probe} accessibilityRole="button" accessibilityLabel={label}
      disabled={busy} onPress={() => {void read(probe);}} style={{padding: 12, borderWidth: 1, borderColor: colors.border}}>
      <Text style={{color: colors.accent}}>{busy ? 'Reading…' : label}</Text>
    </TouchableOpacity>)}
    <Text style={{color: colors.textSecondary}}>For a bracketed observation, read receiver diagnostics, then local telemetry, then receiver diagnostics again within 15 seconds between each read. The comparison never proves coordinate acquisition time.</Text>
    <Text style={{color: colors.textSecondary}}>{reports.length} / 24 redacted reports. A coordinate change is not proof of a fresh fix. Receiver diagnostics are separate from cached coordinates.</Text>
    {last && <Text style={{color: colors.textPrimary}}>Last probe: {last.outcome}</Text>}
    <TouchableOpacity accessibilityRole="button" accessibilityLabel="Clear report list" disabled={busy || !reports.length}
      onPress={() => {setReports([]); setMessage('Local report list cleared.');}}>
      <Text style={{color: colors.accent}}>Clear report list</Text>
    </TouchableOpacity>
    <TouchableOpacity testID="node-gps-export" accessibilityRole="button" accessibilityLabel="Export redacted report" disabled={busy || !reports.length || !nativeFileExport.isSupported()}
      onPress={() => {nativeFileExport.saveJson('bushmesh-node-gps-diagnostics.json',
        serializeNodeGpsReports(reports))
        .then(() => setMessage('Redacted diagnostic report exported.'))
        .catch(() => setMessage('Export failed or cancelled.'));}}>
      <Text style={{color: colors.accent}}>Export redacted report</Text>
    </TouchableOpacity>
    {!!message && <Text accessibilityRole="alert" style={{color: colors.textPrimary}}>{message}</Text>}
    {last && <Text selectable style={{color: colors.textPrimary}}>{JSON.stringify(last, null, 2)}</Text>}
    {!!latestCorrelation && <Text selectable style={{color: colors.textPrimary}}>
      {'Receiver correlation (diagnostic only): ' + JSON.stringify(latestCorrelation, null, 2)}
    </Text>}
  </View>;
}
