import React, {useEffect, useRef, useState} from 'react';
import {AppState, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View} from 'react-native';
import {devicePreferences} from '../device/devicePreferences';
import {DEFAULT_LOCAL_VEHICLE, decodeLocalVehicleProfile, type LocalVehicleProfile, type TravelGroupBinding} from '../device/devicePreferenceCodec';
import {ChatManagementDialog, type ChatManagementSelection} from '../radio/chatManagement/ChatManagementDialog';
import {chatPreferenceStore, type ChatConfiguration} from '../radio/chatManagement/chatPreferences';
import {useChatManagement} from '../radio/chatManagement/useChatManagement';
import {useRadioConnection} from '../state/RadioConnectionContext';
import {colors} from '../theme/colors';
import {bindingMatches} from './convoyVoiceSubmission';
import {resolveTravelGroup, travelGroupBinding, verifyTravelGroup} from './travelGroup';

function Action({label, disabled = false, onPress}: {label: string; disabled?: boolean; onPress: () => void}) {
  return <TouchableOpacity accessibilityRole="button" accessibilityLabel={label} accessibilityState={{disabled}}
    disabled={disabled} onPress={onPress} style={[styles.action, disabled && styles.disabled]}>
    <Text style={styles.actionText}>{label}</Text>
  </TouchableOpacity>;
}

/** Private carrier travel groups. No new transport, credentials, roster or location publication. */
export function TravelGroupScreen(): React.JSX.Element {
  const management = useChatManagement();
  const radio = useRadioConnection();
  const [saved, setSaved] = useState<TravelGroupBinding | null>(null);
  const [vehicle, setVehicle] = useState<LocalVehicleProfile>(DEFAULT_LOCAL_VEHICLE);
  const [storageReady, setStorageReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [dialog, setDialog] = useState<ChatManagementSelection | null>(null);
  const [foreground, setForeground] = useState(AppState.currentState !== 'background');
  const alive = useRef(false);
  const writing = useRef(false);
  const selected = useRef<TravelGroupBinding | null>(null);
  const attempted = useRef('');
  const live = useRef({radio, management});
  live.current = {radio, management};
  useEffect(() => {
    alive.current = true;
    devicePreferences.initialize().then(() => {
      if (!alive.current) return;
      if (!devicePreferences.isSupported() || devicePreferences.getError()) {
        setNotice('Protected device preferences unavailable. Selection and vehicle profile cannot be saved.');
        return;
      }
      const prefs = devicePreferences.getSnapshot();
      selected.current = prefs.travelGroup ?? null;
      setSaved(selected.current);
      setVehicle(decodeLocalVehicleProfile(prefs.localVehicle));
      setStorageReady(true);
    }).catch(() => {if (alive.current) setNotice('Device preferences could not be loaded.');});
    const subscription = AppState.addEventListener('change', state => {
      setForeground(state === 'active');
      if (state !== 'active') {
        attempted.current = '';
        setDialog(null);
        live.current.management.invalidate();
      }
    });
    return () => {alive.current = false; subscription.remove();};
  }, []);
  const {radio: radioId, sessionEpoch, busy, radioBusy, refresh, ready} = management;
  useEffect(() => {
    if (!foreground || !radioId) {attempted.current = ''; return;}
    if (busy || radioBusy || !storageReady) return;
    const key = JSON.stringify([radioId, sessionEpoch]);
    if (attempted.current === key) return;
    attempted.current = key;
    refresh(true).catch(() => undefined);
  }, [foreground, radioId, sessionEpoch, busy, radioBusy, storageReady, refresh]);

  const blocked = !storageReady || saving || busy || radioBusy || !foreground;
  const selectedChat = ready && foreground && !saving
    ? resolveTravelGroup(saved, radioId, management.chats, management.preferences) : null;

  const save = async (binding: TravelGroupBinding | null, candidate?: ChatConfiguration) => {
    if (!storageReady || writing.current) return;
    writing.current = true;
    setSaving(true);
    setNotice('');
    try {
      let next = binding;
      if (candidate) {
        const port = {
          getChatRadio: () => live.current.radio.getChatRadio(),
          getChatSessionEpoch: () => live.current.radio.getChatSessionEpoch(),
          verifyChatConfiguration: (chat: ChatConfiguration) => live.current.radio.verifyChatConfiguration(chat),
          loadPreferences: () => chatPreferenceStore.load(),
        };
        next = await verifyTravelGroup(port, candidate, binding ?? undefined);
        if (!next) throw new Error('stale');
      }
      if (!alive.current) return;
      await devicePreferences.update({travelGroup: next});
      if (devicePreferences.getError()) throw new Error('storage');
      if (!alive.current) return;
      selected.current = next;
      setSaved(next);
      setNotice(next ? 'Travel group saved. Private channel only; no authenticated membership.' :
        'Travel group deselected. Radio channel and history retained.');
    } catch {
      if (alive.current) {
        setNotice('Travel group selection could not be confirmed. Refresh and select again.');
        live.current.management.invalidate();
        if (devicePreferences.getError()) setStorageReady(false);
      }
    } finally {
      writing.current = false;
      if (alive.current) setSaving(false);
    }
  };

  const saveVehicle = async () => {
    if (blocked || writing.current) return;
    writing.current = true;
    setSaving(true);
    try {
      const next = decodeLocalVehicleProfile(vehicle);
      await devicePreferences.update({localVehicle: next});
      if (devicePreferences.getError()) throw new Error('storage');
      if (alive.current) {setVehicle(next); setNotice('Local vehicle profile saved on this phone only.');}
    } catch {
      if (alive.current) {setStorageReady(false); setNotice('Vehicle profile save could not be confirmed.');}
    } finally {
      writing.current = false;
      if (alive.current) setSaving(false);
    }
  };

  if (dialog) {
    return <ChatManagementDialog selection={dialog} controller={management}
      onClose={() => setDialog(null)}
      onProvisioned={chat => {save(null, chat).catch(() => undefined);}}
      onLeft={chat => {
        // Existing protected removal path confirms radio removal. Never erase another group.
        const prior = selected.current;
        if (prior?.configurationId === chat.id && prior.radioId === chat.radio &&
          dialog.kind === 'settings' && prior.incarnation === dialog.incarnation) {
          save(null).catch(() => undefined);
        }
      }}/>;
  }
  return <ScrollView style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
    <Text style={styles.title}>Private travel groups</Text>
    <Text style={styles.body}>A shared MeshCore channel for your trip. Anyone with its key may access it. No verified member list or administrator rights.</Text>
    <View style={styles.section}>
      <Text style={styles.heading}>{saved?.channelName ?? 'No travel group selected'}</Text>
      <Text style={styles.body}>Radio: {radioId ? 'Connected identity available' : 'Not connected or identity unavailable'}</Text>
      <Text style={styles.body}>Channel: {selectedChat ? 'Ready · selected private channel' : saved ? (ready ? 'Saved choice · channel unavailable on this radio' : 'Saved choice · checking conversation') : 'Not selected'}</Text>
      <Text style={styles.body}>Authenticated membership: not provided by travel groups</Text>
      <Text style={styles.body}>Location sharing: group selection does not start sharing. Manage consent and live status in Convoy GPS & tracking.</Text>
      {saved && <Action label="Stop using travel group (keep channel)" disabled={blocked} onPress={() => {save(null).catch(() => undefined);}}/>}
    </View>
    <View style={styles.section}>
      <Text style={styles.heading}>Create or join</Text>
      <Action label="Refresh radio travel groups" disabled={blocked || !radioId} onPress={() => {refresh().catch(() => undefined);}}/>
      <Action label="Create named travel group" disabled={blocked || !ready || !radioId}
        onPress={() => {if (radioId) setDialog({kind: 'create', radio: radioId});}}/>
      <Action label="Join travel group by invitation" disabled={blocked || !ready || !radioId}
        onPress={() => {if (radioId) setDialog({kind: 'join', radio: radioId});}}/>
      {management.capacity && <Text style={styles.body}>{management.capacity.used} / {management.capacity.total} channel slots used</Text>}
      {ready && management.chats.flatMap(chat => {
        const binding = travelGroupBinding(chat, management.preferences);
        if (!binding) return [];
        const current = bindingMatches(saved, binding);
        return [<View key={chat.id} style={styles.section}>
          <Text style={styles.heading}>{management.preferences[chat.id]?.displayName || chat.name}{current ? ' · Selected' : ''}</Text>
          <Text style={styles.body}>Channel {chat.slot} · {chat.name} · private shared key</Text>
          <Action label={'Select ' + chat.name} disabled={blocked || current}
            onPress={() => {save(binding, chat).catch(() => undefined);}}/>
          <Action label={'Invitations / leave channel: ' + chat.name} disabled={blocked}
            onPress={() => setDialog({kind: 'settings', chat, incarnation: binding.incarnation})}/>
        </View>];
      })}
      <Text style={styles.body}>Leaving a channel removes it from this radio through Radio chat settings. It does not revoke keys held by other people.</Text>
    </View>
    <View style={styles.section}>
      <Text style={styles.heading}>My vehicle · local only</Text>
      {(['name', 'vehicle', 'callsign'] as const).map(key => <View key={key}>
        <Text style={styles.body}>{key === 'name' ? 'Driver / display name' : key === 'vehicle' ? 'Vehicle description' : 'Callsign'}</Text>
        <TextInput accessibilityLabel={key === 'name' ? 'Driver display name' : key === 'vehicle' ? 'Vehicle description' : 'Callsign'}
          value={vehicle[key]} editable={!blocked} maxLength={80} style={styles.input}
          onChangeText={value => setVehicle(previous => ({...previous, [key]: value}))}/>
      </View>)}
      <Action label="Save local vehicle profile" disabled={blocked} onPress={() => {saveVehicle().catch(() => undefined);}}/>
      <Text style={styles.body}>Driver name and description stay local. Callsign and vehicle colour may be shared only when you explicitly start private-channel tracking. They are not authenticated identities.</Text>
    </View>
    {!!management.error && <Text accessibilityRole="alert" style={styles.body}>{management.error}</Text>}
    {!!notice && <Text accessibilityRole="alert" style={styles.body}>{notice}</Text>}
  </ScrollView>;
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: colors.background},
  content: {padding: 16, gap: 14},
  title: {fontSize: 23, fontWeight: '700', color: colors.textPrimary},
  heading: {fontSize: 17, fontWeight: '600', color: colors.textPrimary},
  body: {fontSize: 14, color: colors.textSecondary},
  section: {padding: 12, gap: 8, borderWidth: 1, borderColor: colors.border, borderRadius: 10},
  action: {minHeight: 48, padding: 12, borderRadius: 8, borderWidth: 1, borderColor: colors.accent},
  actionText: {fontSize: 15, color: colors.textPrimary, fontWeight: '600'},
  disabled: {opacity: 0.45},
  input: {color: colors.textPrimary, borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 12},
});
