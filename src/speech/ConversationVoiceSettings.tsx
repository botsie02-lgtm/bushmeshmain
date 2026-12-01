import React, {useEffect, useRef, useState} from 'react';
import {AppState, StyleSheet, Switch, Text, TouchableOpacity, View} from 'react-native';
import {chatPreferenceStore, type ChatPreferenceSnapshot, type ChatPreferences} from '../radio/chatManagement/chatPreferences';
import type {RadioConversationScope} from '../screens/radioMessenger/messengerModel';
import {useBushMesh, type BushMeshChannelMessage} from '../state/BushMeshContext';
import {useSpeech} from '../state/SpeechContext';
import {nativeSpeech} from '../native/NativeSpeech';
import {decodeUnverifiedChannelPosition} from '../convoy/fieldLocation/channelFieldWire';
import {colors} from '../theme/colors';

function matches(a: RadioConversationScope, b: RadioConversationScope) {
  return a.radioId === b.radioId && a.channelGeneration === b.channelGeneration && a.channelIndex === b.channelIndex && a.channelName === b.channelName;
}
export function preferenceScope(p: ChatPreferences): RadioConversationScope | null {
  const c = p.configuration;
  if (!c || p.retired !== false || !Number.isSafeInteger(p.incarnation) || !p.incarnation || p.incarnation < 1) return null;
  return {radioId: c.radio, channelIndex: String(c.slot), channelName: c.name, channelGeneration: 'config:' + p.incarnation + ':' + c.id};
}
export function latestVoiceMessage(messages: readonly BushMeshChannelMessage[], scope: RadioConversationScope) {
  return messages.filter(m => m.direction === 'received' && m.conversation?.provenance === 'local-observation' &&
    matches(m.conversation, scope) && m.channelIndex === scope.channelIndex && m.channelName === scope.channelName &&
    m.text.trim().length > 0 && Number.isFinite(Date.parse(m.createdAt)) && !decodeUnverifiedChannelPosition(m.text) &&
    !m.observation?.retentionReason).sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
}

export function ConversationVoiceSettings({scope}: {scope?: RadioConversationScope}) {
  const {channelMessages, messagePersistenceStatus} = useBushMesh();
  const {supported, runtimeState} = useSpeech();
  const [entries, setEntries] = useState<ChatPreferenceSnapshot>({});
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [now, setNow] = useState(Date.now());
  const pending = useRef(false);
  const mounted = useRef(false);
  const playing = useRef(false);
  const live = useRef({channelMessages, messagePersistenceStatus});
  live.current = {channelMessages, messagePersistenceStatus};
  useEffect(() => {
    mounted.current = true;
    const unsubscribe = chatPreferenceStore.subscribe(value => {if (mounted.current) setEntries(value);});
    chatPreferenceStore.load().then(value => {if (mounted.current) {setEntries(value); setReady(true);}}).catch(() => {if (mounted.current) setNotice('Protected conversation preferences unavailable.');});
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => {mounted.current = false; unsubscribe(); clearInterval(timer); if (playing.current) nativeSpeech.stopOrdinary().catch(() => undefined);};
  }, []);
  const run = async (operation: () => Promise<void>) => {
    if (pending.current || !mounted.current || AppState.currentState !== 'active') return;
    pending.current = true; setBusy(true); setNotice('');
    try {await operation();} catch {if (mounted.current) setNotice('Action unavailable or not saved. Refresh conversation or voice readiness.');}
    finally {pending.current = false; if (mounted.current) {setBusy(false); setNow(Date.now());}}
  };
  const update = (p: ChatPreferences, patch: {autoRead?: boolean; speechMutedUntilMs?: number}) => run(async () => {
    if (!p.configuration || !p.incarnation) return;
    await chatPreferenceStore.updateSpeech(p.configuration, p.incarnation, patch);
  });
  const replay = (p: ChatPreferences, target: RadioConversationScope) => run(async () => {
    const fresh = await chatPreferenceStore.load();
    const current = p.configuration && fresh[p.configuration.id];
    const actual = current && preferenceScope(current);
    if (!mounted.current || AppState.currentState !== 'active' || !actual || !matches(actual, target) || live.current.messagePersistenceStatus !== 'ready') throw new Error('Readback scope changed.');
    const message = latestVoiceMessage(live.current.channelMessages ?? [], target);
    if (!message) throw new Error('No appropriate message.');
    playing.current = true;
    try {if (!await nativeSpeech.speakOrdinaryAndWait(message.text)) throw new Error('Voice unavailable.');}
    finally {playing.current = false;}
  });
  const rows = Object.entries(entries).flatMap(([id, p]) => {
    const target = preferenceScope(p);
    return target && (!scope || matches(scope, target)) ? [{id, p, target}] : [];
  });
  return <View style={styles.list}>
    {!ready && !notice && <Text style={styles.detail}>Loading saved conversations…</Text>}
    {ready && !rows.length && <Text style={styles.detail}>No matching protected conversation. Open Radio to verify and save a chat.</Text>}
    {rows.map(({id, p, target}) => {
      const name = p.displayName || target.channelName;
      const muted = (p.speechMutedUntilMs ?? 0) > now;
      return <View key={id} style={styles.card}>
        <Text style={styles.heading}>{name} · Channel {target.channelIndex}</Text>
        <View style={styles.row}><Text style={styles.label}>Auto-read</Text><Switch accessibilityLabel={'Auto-read ' + name} value={p.autoRead !== false} disabled={busy} onValueChange={value => {void update(p, {autoRead: value});}} /></View>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={(muted ? 'Unmute ' : 'Mute for 15 minutes ') + name} disabled={busy} style={styles.button} onPress={() => {void update(p, {speechMutedUntilMs: muted ? 0 : Date.now() + 15 * 60000});}}><Text style={styles.label}>{muted ? 'Muted · tap to unmute' : 'Mute speech for 15 minutes'}</Text></TouchableOpacity>
        <TouchableOpacity accessibilityRole="button" accessibilityLabel={'Replay latest message ' + name} disabled={busy || !supported || runtimeState !== 'ready' || messagePersistenceStatus !== 'ready' || !latestVoiceMessage(channelMessages ?? [], target)} style={styles.button} onPress={() => {void replay(p, target);}}><Text style={styles.label}>Replay latest received message</Text></TouchableOpacity>
      </View>;
    })}
    {!!notice && <Text accessibilityLiveRegion="polite" style={styles.detail}>{notice}</Text>}
  </View>;
}
const styles = StyleSheet.create({
  list: {gap: 10}, card: {borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: 12, gap: 8},
  row: {flexDirection: 'row', alignItems: 'center', minHeight: 48}, heading: {fontSize: 16, color: colors.textPrimary, fontWeight: '700'},
  label: {flex: 1, fontSize: 15, color: colors.textPrimary}, detail: {fontSize: 14, color: colors.textSecondary},
  button: {minHeight: 48, justifyContent: 'center', borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 10},
});
