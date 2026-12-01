import React, {useEffect, useMemo, useRef, useState} from 'react';
import {AppState, StyleSheet, Text, TextInput, TouchableOpacity, View} from 'react-native';
import {useOptionalLocationSession} from '../../state/LocationSessionContext';
import {appRadioConnectionService} from '../../radio/AppRadioConnectionService';
import type {ChatManagementController} from '../../radio/chatManagement/useChatManagement';
import {colors} from '../../theme/colors';
import {ChannelFieldLocationSession, CHANNEL_FIELD_PRIVACY_WARNING,
  FieldAirtimeLedger, type ChannelFieldSnapshot, type FieldCadenceSeconds} from './ChannelFieldLocationSession';
import {FIELD_VEHICLE_COLORS, type FieldVehicleColor} from './channelFieldWire';
import {createScopedFieldLocationPort} from './scopedFieldLocationPort';
import {readRealAndroidLocation} from './existingPorts';
import {projectExplicitChannelMarkers} from './mapProjection';
import {devicePreferences} from '../../device/devicePreferences';
import {decodeLocalVehicleProfile, type TravelGroupBinding} from '../../device/devicePreferenceCodec';
import {resolveTravelGroup} from '../travelGroup';

// One conservative budget for this app process, including diagnostic and operational entry points.
const processFieldLedger = new FieldAirtimeLedger();

function Choice({label, selected, disabled, onPress}: {label: string; selected?: boolean; disabled?: boolean; onPress: () => void}) {
  return <TouchableOpacity accessibilityRole="button" accessibilityLabel={label} accessibilityState={{selected, disabled}}
    disabled={disabled} onPress={onPress} style={[styles.choice, selected && styles.selected]}>
    <Text style={styles.text}>{label}</Text>
  </TouchableOpacity>;
}

/** Mounted for the lifetime of the operational map, not the settings page. */
export function useOperationalFieldTracking(management: ChatManagementController, messagingIdle: boolean, ordinaryIdleNow: () => boolean = () => true) {
  const location = useOptionalLocationSession();
  const [destination, setDestination] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [color, setColor] = useState<FieldVehicleColor>('lime');
  const [cadence, setCadence] = useState<FieldCadenceSeconds>(120);
  const [consent, setConsent] = useState(false);
  const [savedGroup, setSavedGroup] = useState<TravelGroupBinding | null>(null);
  const [profileReady, setProfileReady] = useState(false);
  const [snapshot, setSnapshot] = useState<ChannelFieldSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const alive = useRef(true);
  const generation = useRef(0);
  const running = useRef<{session: ChannelFieldLocationSession; unsubscribe: () => void; isCurrent: () => boolean} | null>(null);
  const live = useRef({location, management, messagingIdle, destination, ordinaryIdleNow});
  live.current = {location, management, messagingIdle, destination, ordinaryIdleNow};

  const stop = (message: string) => {
    generation.current += 1;
    const record = running.current;
    running.current = null;
    record?.unsubscribe();
    record?.session.dispose();
    if (alive.current) {
      setSnapshot(null); setConsent(false); setBusy(false); setNotice(message);
    }
  };
  useEffect(() => {
    alive.current = true;
    devicePreferences.initialize().then(() => {
      if (!alive.current) return;
      if (!devicePreferences.isSupported() || devicePreferences.getError()) {
        setNotice('Protected vehicle preferences unavailable.'); return;
      }
      const prefs = devicePreferences.getSnapshot();
      const profile = decodeLocalVehicleProfile(prefs.localVehicle);
      setName(profile.callsign); setColor(profile.trackingColor ?? 'lime');
      setSavedGroup(prefs.travelGroup ?? null); setProfileReady(true);
    }).catch(() => {if (alive.current) setNotice('Vehicle preferences could not be read.');});
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active') stop('Sharing stopped: app left foreground.');
    });
    return () => {alive.current = false; sub.remove(); stop('');};
    // Mount lifetime only; stop uses refs and stable state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const radio = management.radio;
  const epoch = management.sessionEpoch;
  useEffect(() => {
    stop('Sharing is off. Select and consent to a private conversation.');
    setDestination(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [radio, epoch]);

  const eligible = management.ready ? management.chats.filter(c => c.privateChannel &&
    !c.name.trim().startsWith('#') && !/^public$/i.test(c.name.trim()) &&
    management.preferences[c.id]?.retired === false) : [];
  const offeredGroup = management.ready ? resolveTravelGroup(savedGroup, radio, eligible, management.preferences) : null;
  const selected = eligible.find(c => c.id === destination);
  const enabled = snapshot?.sharingEnabled === true;
  useEffect(() => {
    if ((running.current || busy) && (!selected || !management.ready || (running.current && !running.current.isCurrent()))) stop('Sharing stopped: selected conversation unavailable.');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, management.ready, management.preferences, location?.nativeSource, location?.providerLabel, busy]);
  const gpsReady = location?.nativeSource === true && location?.providerLabel === 'Android GPS' &&
    (location.status === 'tracking' || location.status === 'tracking-no-link');
  const canStart = profileReady && !!selected && consent && gpsReady && /^[A-Za-z0-9_-]{1,12}$/.test(name) &&
    !busy && !management.radioBusy && !management.busy;

  async function start() {
    if (!canStart || !selected || running.current || AppState.currentState !== 'active') return;
    const attempt = ++generation.current;
    const config = {...selected};
    const incarnation = management.preferences[config.id]?.incarnation;
    const current = () => alive.current && generation.current === attempt &&
      AppState.currentState === 'active' && live.current.destination === config.id &&
      live.current.management.radio === config.radio && live.current.management.sessionEpoch === epoch &&
      live.current.management.preferences[config.id]?.incarnation === incarnation &&
      live.current.management.preferences[config.id]?.retired === false &&
      live.current.location?.nativeSource === true && live.current.location?.providerLabel === 'Android GPS';
    setBusy(true); setNotice('');
    try {
      // One durable vehicle profile shared with travel-group settings. No consent is persisted.
      const profile = decodeLocalVehicleProfile(devicePreferences.getSnapshot().localVehicle);
      await devicePreferences.update({localVehicle: {...profile, callsign: name, trackingColor: color}});
      if (devicePreferences.getError() || !current()) throw new Error('Vehicle profile or consent changed.');
      await appRadioConnectionService.verifyFieldLocationCredential(config);
      if (!current()) throw new Error('Consent or radio changed.');
      const scope = appRadioConnectionService.captureFieldLocationScope(config.id);
      if (!scope || scope.incarnation !== incarnation || !current()) throw new Error('Channel observation boundary unavailable.');
      const port = createScopedFieldLocationPort(scope, Date.now(), current, () => live.current.messagingIdle && live.current.ordinaryIdleNow(), () => {
        const gps = live.current.location;
        return gps?.nativeSource === true && gps.providerLabel === 'Android GPS' &&
          (gps.status === 'tracking' || gps.status === 'tracking-no-link') &&
          !!gps.latestFix && gps.latestFix.accuracyMeters != null && gps.latestFix.accuracyMeters >= 0 &&
          gps.latestFix.accuracyMeters <= 100 && Date.now() - gps.latestFix.timestampMs <= 30_000 &&
          gps.latestFix.timestampMs <= Date.now() + 5_000;
      });
      const session = new ChannelFieldLocationSession(port, () => {
        const gps = live.current.location;
        return gps ? readRealAndroidLocation(gps) : {providerId: 'none', status: 'stopped', fix: null};
      }, Date.now, {color, cadenceSeconds: cadence, ledger: processFieldLedger});
      const record = {session, unsubscribe: () => {}, isCurrent: () => current() && appRadioConnectionService.isFieldLocationScopeCurrent(scope)};
      running.current = record;
      let started = false;
      record.unsubscribe = session.subscribe(() => {
        if (running.current !== record || !alive.current) return;
        const next = session.snapshot();
        if (started && !next.sharingEnabled) {stop('Sharing stopped: radio or channel scope invalidated.'); return;}
        setSnapshot(next);
      });
      started = await session.start({channelIndex: config.slot, claimedLabel: name, privacyWarningAccepted: true});
      if (!started || !current() || running.current !== record) throw new Error('Sharing unavailable.');
      setConsent(false); setBusy(false);
      void session.shareLatestFix().catch(() => undefined);
    } catch {
      if (generation.current === attempt) stop('Cannot start. Verify a privately shared key, refresh conversations, wait for radio sync and start Android GPS.');
    }
  }

  const fix = location?.latestFix;
  const fixAvailable = gpsReady && !!fix && Number.isFinite(fix.timestampMs) &&
    Date.now() - fix.timestampMs <= 30_000 && fix.timestampMs <= Date.now() + 5_000 &&
    fix.accuracyMeters != null && Number.isFinite(fix.accuracyMeters) && fix.accuracyMeters >= 0 && fix.accuracyMeters <= 100;
  const positions = useMemo(() => snapshot?.sharingEnabled ? projectExplicitChannelMarkers(snapshot.remoteMarkers, Date.now()).map(position => ({
      ...position, freshness: snapshot.remoteMarkers.find(marker => position.id === 'channel-field:' + marker.channelIndex + ':' + marker.claimedSession)?.freshness ?? 'lost' as const,
    })) : [], [snapshot]);
  const panel = <View style={styles.panel}>
    <Text style={styles.title}>Private-channel vehicle tracking · {enabled ? 'ON' : 'OFF'}</Text>
    <Text style={styles.warning}>{CHANNEL_FIELD_PRIVACY_WARNING}</Text>
    <Text style={styles.text}>Foreground only. Coordinates may be retained in Radio history. Stop cannot recall commands already submitted. Use a privately shared random key, never a public or hashtag channel.</Text>
    {!enabled && !busy ? <>
      <Choice label="Refresh tracking conversations" disabled={!radio || management.busy || management.radioBusy}
        onPress={() => {stop('Refreshing conversations.'); setDestination(null); void management.refresh().catch(() => undefined);}} />
      {eligible.map(c => <Choice key={c.id} label={(offeredGroup?.id === c.id ? 'Selected travel group: ' : '') + c.name + ' · Ch ' + c.slot} selected={destination === c.id}
        onPress={() => {stop('Confirm sharing for this conversation.'); setDestination(c.id);}} />)}
      {!eligible.length ? <Text style={styles.text}>Create or join a private conversation in Radio, then refresh here.</Text> : null}
      <Text style={styles.text}>Tracking uses your saved vehicle callsign and colour. Changes are saved only when you explicitly start sharing; selecting a travel group never starts sharing.</Text>
      <TextInput accessibilityLabel="Tracking vehicle name" value={name} onChangeText={v => {setName(v); setConsent(false);}}
        maxLength={12} autoCapitalize="none" placeholder="Vehicle name (1–12 letters/numbers)" placeholderTextColor={colors.textSecondary} style={styles.input} />
      <Text style={styles.text}>Vehicle colour</Text>
      <View style={styles.choices}>{FIELD_VEHICLE_COLORS.map(c => <Choice key={c} label={c} selected={color === c}
        onPress={() => {setColor(c); setConsent(false);}} />)}</View>
      <Text style={styles.text}>Minimum update interval (slower if stationary, poor GPS or congestion)</Text>
      <View style={styles.choices}>{([60, 120, 180] as const).map(c => <Choice key={c} label={c + 's'} selected={cadence === c}
        onPress={() => {setCadence(c); setConsent(false);}} />)}</View>
      {!gpsReady ? <Choice label="Start Android GPS" disabled={!location} onPress={() => {void location?.startNativeGps().catch(() => undefined);}} /> : null}
      <TouchableOpacity accessibilityRole="checkbox" accessibilityLabel="Consent to private-channel position sharing" accessibilityState={{checked: consent}} style={styles.choice}
        onPress={() => setConsent(v => !v)}><Text style={styles.text}>{consent ? '✓ ' : ''}I confirm this privately shared key and consent to coordinate sharing.</Text></TouchableOpacity>
      <Choice label="Start unverified tracking" disabled={!canStart} onPress={() => {void start();}} />
    </> : <Choice label="Stop position sharing" onPress={() => stop('Sharing stopped. New consent required.')} />}
    {!!notice && <Text accessibilityLiveRegion="polite" style={styles.warning}>{notice}</Text>}
    {enabled ? <Text style={styles.text}>{!fixAvailable ? 'GPS unavailable or stale; no position will be sent.' : snapshot?.lastSubmission === 'submitted-to-meshcore' ? 'Submitted to radio; peer receipt unknown.' :
      snapshot?.lastSubmission === 'failed-or-unknown' ? 'Routine send deferred or failed; no delivery claim.' :
      'Waiting for a fresh genuine GPS fix and available airtime.'} · {snapshot?.remoteMarkers.length ?? 0} unverified vehicles heard.</Text> : null}
  </View>;

  return {panel, positions,
    sharing: enabled || busy ? {label: enabled ? (fixAvailable ? 'UNVERIFIED SHARING ON' : 'SHARING ON · GPS UNAVAILABLE') : 'STARTING SHARING',
      onStop: () => stop('Sharing stopped. New consent required.')} : undefined};
}

const styles = StyleSheet.create({
  panel: {gap: 10}, title: {color: colors.textPrimary, fontSize: 16, fontWeight: '800'},
  text: {color: colors.textPrimary, fontSize: 14}, warning: {color: colors.warning, fontSize: 13},
  choice: {borderColor: colors.border, borderWidth: 1, borderRadius: 8, minHeight: 46, padding: 10, justifyContent: 'center'},
  selected: {borderColor: colors.accent, borderWidth: 2}, choices: {flexDirection: 'row', flexWrap: 'wrap', gap: 6},
  input: {color: colors.textPrimary, borderColor: colors.border, borderWidth: 1, borderRadius: 8, padding: 10, minHeight: 48},
});
