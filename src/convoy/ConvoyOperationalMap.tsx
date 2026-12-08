import React, {useCallback, useEffect, useLayoutEffect, useRef, useState} from 'react';
import {Alert, AppState, ScrollView, StyleSheet, Text, TouchableOpacity, View} from 'react-native';
import {ConvoyMapProps, ConvoySettingsPage} from '../maps/ConvoyMap';
import {devicePreferences} from '../device/devicePreferences';
import {DEFAULT_CONVOY_PREFERENCES, ConvoyPreferences, ConvoyMicrophoneBinding} from '../device/devicePreferenceCodec';
import {useChatManagement} from '../radio/chatManagement/useChatManagement';
import {ChatConfiguration, chatPreferenceStore} from '../radio/chatManagement/chatPreferences';
import {useRadioConnection} from '../state/RadioConnectionContext';
import {useBushMesh} from '../state/BushMeshContext';
import {nativeSpeech} from '../native/NativeSpeech';
import {convoySpeechPolicy} from '../speech/convoySpeechPolicy';
import {useDictation, DictationDestination} from '../speech/VoiceComposerControls';
import {VoiceAudioSettings} from '../screens/RadioMessagingSettingsScreen';
import {DeviceGpsSettingsPanel} from '../components/DeviceGpsSettingsPanel';
import {MapPackCatalogPanel} from '../components/MapPackCatalogPanel';
import {colors} from '../theme/colors';
import {useOperationalFieldTracking} from './fieldLocation/useOperationalFieldTracking';
import {OperationalMessageWindow, DEFAULT_OVERLAY_DURATION_MS, OVERLAY_DURATIONS_MS, type IncomingConvoyNotice} from './operationalMessageWindow';
import {conversationKey, equalScope} from '../screens/radioMessenger/messengerModel';
import {useConvoyWaypoints} from './navigation/ConvoyWaypointPanel';
import type {MapCoordinate} from '../maps/offlineMapPacks';
import type {ConvoyMapFix} from '../maps/convoyMapModel';
import {bindingFor, bindingMatches, bindingScope, resolveMicrophoneChat, submitConvoyVoice, unresolvedVoiceSubmission} from './convoyVoiceSubmission';

import {evaluateVerifiedOperationalOverview} from './verifiedOperationalOverview';

const INFORMATIONAL_QUICK_MESSAGES = [
  {label: 'Regroup', text: 'Regroup requested.'},
  {label: 'Hazard', text: 'Hazard reported. Proceed with caution.'},
  {label: 'Stop', text: 'Stop when safe.'},
  {label: 'Assistance', text: 'Assistance requested. Please respond.'},
] as const;

let submissionSequence = 0;
const submissionPrefix = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);

function Choice({label, detail, selected, onPress, disabled = false}: {label: string; detail?: string; selected?: boolean; onPress: () => void; disabled?: boolean}) {
  return <TouchableOpacity accessibilityRole="button" accessibilityLabel={label} accessibilityState={{selected, disabled}}
    disabled={disabled} onPress={onPress} style={[styles.choice, selected && styles.selected, disabled && {opacity: 0.45}]}>
    <Text style={styles.label}>{label}</Text>{detail ? <Text style={styles.detail}>{detail}</Text> : null}
  </TouchableOpacity>;
}

/** Operational Convoy UI only. Uses the same radio catalogue, owning service,
 * encrypted journal and finite native dictation as Radio; no background listener. */
export function ConvoyOperationalMap({map, nativeNavigationFix = null, tripPanel, destinationPanel}: {
  map: React.ReactElement<ConvoyMapProps>; nativeNavigationFix?: ConvoyMapFix | null; tripPanel?: React.ReactNode;
  destinationPanel?: (coordinate: MapCoordinate | null, save: (coordinate: MapCoordinate) => Promise<boolean>, canSave: boolean, returnToMap: () => void) => React.ReactNode;
}) {
  const navigation = useConvoyWaypoints(nativeNavigationFix, map.props.nowMs);
  const [selectedDestination, setSelectedDestination] = useState<MapCoordinate | null>(null);
  const management = useChatManagement();
  const radio = useRadioConnection();
  const history = useBushMesh();
  const verifiedInput = map.props.operationalControls?.verifiedOperationalInput ?? null;
  const [, setOverviewClock] = useState(0);
  useEffect(() => {
    if (!verifiedInput) return;
    const timer = setInterval(() => setOverviewClock(value => value + 1), 5000);
    return () => clearInterval(timer);
  }, [verifiedInput]);
  const overview = verifiedInput?.roster.convoyId === map.props.activeConvoyId
    ? evaluateVerifiedOperationalOverview(verifiedInput, Date.now()) : null;
  const [prefs, setPrefs] = useState<ConvoyPreferences>(DEFAULT_CONVOY_PREFERENCES);
  const [loaded, setLoaded] = useState(false);
  const [loadDone, setLoadDone] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [page, setPage] = useState<ConvoySettingsPage | null>(null);
  const applicationSettingsVisible = map.props.operationalControls?.applicationSettingsVisible === true;
  const [brief, setBrief] = useState(true);
  const alive = useRef(true);
  const savingRef = useRef(false);
  const selectedRef = useRef<ConvoyMicrophoneBinding | null>(null);
  const prefsRef = useRef(prefs);
  useEffect(() => {
    alive.current = true;
    devicePreferences.initialize().then(() => {
      if (!alive.current) return;
      const next = devicePreferences.getSnapshot().convoy ?? DEFAULT_CONVOY_PREFERENCES;
      prefsRef.current = next;
      selectedRef.current = next.microphone;
      setPrefs(next);
      setError(devicePreferences.getError() ?? '');
      setLoaded(devicePreferences.isSupported() && !devicePreferences.getError());
      setLoadDone(true);
    });
    return () => {alive.current = false; selectedRef.current = null;};
  }, []);
  const persist = async (patch: Partial<ConvoyPreferences>) => {
    if (!loaded || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setError('');
    const next = {...prefsRef.current, ...patch};
    // Invalidate old selection immediately; admit a replacement only after
    // protected persistence reports successful completion.
    if ('microphone' in patch) selectedRef.current = null;
    try {
      await devicePreferences.update({convoy: next});
      if (devicePreferences.getError()) throw new Error('Convoy preferences could not be saved.');
      if (!alive.current) return;
      prefsRef.current = next;
      selectedRef.current = next.microphone;
      setPrefs(next);
    } catch {
      if (!alive.current) return;
      setError('Convoy preferences could not be saved. Microphone selection is not ready.');
      setLoaded(false);
    } finally {
      savingRef.current = false;
      if (alive.current) setSaving(false);
    }
  };

  // Only enumerate a real connected radio when the user opens the destination
  // page, or when a previously configured microphone needs revalidation.
  const attempted = useRef('');
  const {radio: radioId, sessionEpoch: epoch, busy, radioBusy, refresh} = management;
  useEffect(() => {
    if (!radioId) {attempted.current = ''; return;}
    if ((!prefs.microphone && page !== 'radio') || !loaded || busy || radioBusy) return;
    const key = JSON.stringify([radioId, epoch]);
    if (attempted.current === key) return;
    attempted.current = key;
    refresh(true).catch(() => undefined);
  }, [radioId, epoch, busy, radioBusy, refresh, prefs.microphone, page, loaded]);

  const binding = prefs.microphone;
  const chat = management.ready && radioId === binding?.radioId ? resolveMicrophoneChat(binding, management.chats, management.preferences) : null;
  const live = useRef({radio, history, chat, binding, loaded, page, epoch, applicationSettingsVisible});
  live.current = {radio, history, chat, binding, loaded, page, epoch, applicationSettingsVisible};
  const destination: DictationDestination | undefined = binding && chat && loaded ? (() => {
    const captured = {...binding};
    const capturedChat = {...chat};
    const capturedEpoch = epoch;
    const current = () => {
      const state = live.current;
      return alive.current && state.loaded && !savingRef.current && state.page === null && !state.applicationSettingsVisible &&
        bindingMatches(captured, selectedRef.current) && bindingMatches(captured, state.binding) &&
        state.chat?.id === capturedChat.id && state.radio.getChatRadio() === captured.radioId &&
        state.radio.getChatSessionEpoch() === capturedEpoch && state.history.connectionStatus === 'Connected' &&
        state.history.canSendChannelMessage;
    };
    const prepare = async () => {
      const h = live.current.history;
      if (!current() || !h.messageHistoryAvailable || h.messagePersistenceStatus !== 'ready' ||
          unresolvedVoiceSubmission(h.channelMessages, bindingScope(captured))) {
        throw new Error('Radio or encrypted history is unavailable, or a previous submission is unresolved. Nothing sent.');
      }
      if (!bindingMatches(captured, bindingFor(capturedChat, await chatPreferenceStore.load())) || !current()) {
        throw new Error('Microphone destination changed. Select it again.');
      }
      await live.current.radio.verifyChatConfiguration(capturedChat);
      if (!current()) throw new Error('Radio or destination changed. Nothing sent.');
    };
    return {key: JSON.stringify([bindingScope(captured), capturedEpoch]), isCurrent: current,
      // Convoy never reads or modifies a Radio draft.
      draft: () => '', editDraft: () => undefined,
      autoSubmit: {prepare, submit: (text, guard) => {
        const state = live.current;
        const id = 'convoy-voice-' + submissionPrefix + '-' + ++submissionSequence;
        return submitConvoyVoice({
          sendVerifiedChat: state.radio.sendVerifiedChat,
          loadPreferences: () => chatPreferenceStore.load(),
          addDurableChannelMessage: state.history.addDurableChannelMessage,
          finishDurableSubmission: state.history.finishDurableSubmission,
        }, captured, capturedChat, text, id,
        () => current() && guard() && AppState.currentState === 'active' &&
          live.current.history.messageHistoryAvailable && live.current.history.messagePersistenceStatus === 'ready' &&
          !unresolvedVoiceSubmission(live.current.history.channelMessages.filter(message => message.id !== id), bindingScope(captured)));
      }}};
  })() : undefined;
  const quickRef = useRef(false);
  const quickConfirmation = useRef<object | null>(null);
  const lastQuickAt = useRef<number | null>(null);
  const [quickBusy, setQuickBusy] = useState(false);
  const [quickDetail, setQuickDetail] = useState('');
  const dictation = useDictation(destination, page === null && !applicationSettingsVisible, !loaded || quickBusy);
  const speechOwner = useRef({});
  const microphoneIntent = useRef(false);
  const microphoneAttempt = useRef(0);
  const [audioDetail, setAudioDetail] = useState('');
  const dictationActive = useRef(dictation.active);
  dictationActive.current = dictation.active;
  const tracking = useOperationalFieldTracking(management, !dictation.active && !quickBusy && !management.busy && !management.radioBusy,
    () => !dictationActive.current && !microphoneIntent.current && !quickRef.current && !quickConfirmation.current);
  const requestQuickMessage = (item: typeof INFORMATIONAL_QUICK_MESSAGES[number]) => {
    const captured = destination;
    if (!captured?.autoSubmit || !captured.isCurrent() || quickRef.current || quickConfirmation.current || dictationActive.current || microphoneIntent.current) return;
    const confirmation = {};
    quickConfirmation.current = confirmation;
    const discard = () => {if (quickConfirmation.current === confirmation) quickConfirmation.current = null;};
    Alert.alert('Send ' + item.label.toLowerCase() + ' message?', 'To ' + binding?.channelName + ': ' + item.text +
      '\n\nOrdinary Radio message; sender authentication and peer delivery are not guaranteed. Does not dispatch emergency services.', [
      {text: 'Cancel', style: 'cancel', onPress: discard},
      {text: 'Send', onPress: () => {
        if (quickConfirmation.current !== confirmation) return;
        discard();
        if (!captured.isCurrent() || quickRef.current || dictationActive.current || microphoneIntent.current || AppState.currentState !== 'active') return;
        const now = Date.now();
        if (lastQuickAt.current !== null && now - lastQuickAt.current < 15000) {
          setQuickDetail('Wait before sending another quick message. Review Radio if the last outcome was uncertain.');
          return;
        }
        quickRef.current = true;
        lastQuickAt.current = now;
        setQuickBusy(true);
        setQuickDetail('Preparing verified Radio submission…');
        const guard = () => quickRef.current && captured.isCurrent() && !dictationActive.current && AppState.currentState === 'active';
        const port = captured.autoSubmit!;
        port.prepare().then(() => {
          if (!guard()) return 'Nothing sent. Destination or app state changed.';
          return port.submit(item.text, guard);
        }).then(result => {if (alive.current) setQuickDetail(result);})
          .catch(() => {if (alive.current) setQuickDetail('Submission not completed. Review Radio before retrying.');})
          .finally(() => {quickRef.current = false; if (alive.current) setQuickBusy(false);});
      }},
    ], {cancelable: true, onDismiss: discard});
  };
  const messageWindow = useRef(new OperationalMessageWindow());
  const [incoming, setIncoming] = useState<IncomingConvoyNotice | null>(null);
  const incomingRef = useRef(incoming);
  incomingRef.current = incoming;
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const scopeReady = loaded && !!chat && !!binding && !saving &&
    radio.getChatRadio() === binding.radioId && radio.getChatSessionEpoch() === epoch && history.messageHistoryAvailable &&
    history.messagePersistenceStatus === 'ready' && history.connectionStatus === 'Connected';
  const scopeKey = scopeReady && binding ? conversationKey(bindingScope(binding)) : null;
  const duration = prefs.messageOverlayDurationMs ?? DEFAULT_OVERLAY_DURATION_MS;
  useLayoutEffect(() => {
    const owner = speechOwner.current;
    convoySpeechPolicy.activate(owner);
    return () => convoySpeechPolicy.release(owner);
  }, []);
  useLayoutEffect(() => {
    convoySpeechPolicy.update(speechOwner.current, scopeReady && binding ? bindingScope(binding) : null,
      !foreground || page !== null || applicationSettingsVisible || dictation.active || quickBusy);
  }, [binding, scopeReady, foreground, page, applicationSettingsVisible, dictation.active, quickBusy]);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'background') {quickConfirmation.current = null; microphoneAttempt.current++;}
      setForeground(state === 'active');
    });
    return () => subscription.remove();
  }, []);
  useEffect(() => {
    messageWindow.current.reset(scopeKey && binding && foreground ? bindingScope(binding) : null, Date.now());
    incomingRef.current = null;
    setIncoming(null);
  }, [scopeKey, binding, foreground, epoch]);
  useEffect(() => {
    const visible = foreground && page === null && !applicationSettingsVisible && !dictation.active && !quickBusy && scopeReady;
    const notice = messageWindow.current.consume(history.channelMessages, Date.now(), duration, visible);
    if (!visible) {incomingRef.current = null; setIncoming(null);}
    else if (notice) {incomingRef.current = notice; setIncoming(notice);}
  }, [history.channelMessages, foreground, page, applicationSettingsVisible, dictation.active, quickBusy, scopeReady, duration, scopeKey, epoch]);
  useEffect(() => {
    if (!incoming) return;
    const timer = setTimeout(() => {if (incomingRef.current === incoming) {incomingRef.current = null; setIncoming(null);}}, duration);
    return () => clearTimeout(timer);
  }, [incoming, duration]);
  const cancelRef = useRef(dictation.cancel);
  cancelRef.current = dictation.cancel;
  const changePage = useCallback((next: ConvoySettingsPage | null) => {
    if (next) {quickConfirmation.current = null; microphoneAttempt.current++; cancelRef.current();}
    // Synchronous guard invalidation before React renders the new settings page.
    live.current.page = next;
    setPage(next);
  }, []);
  useEffect(() => {
    setBrief(true);
    if (dictation.state.phase !== 'idle' || !dictation.state.detail) return;
    const timer = setTimeout(() => setBrief(false), 5000);
    return () => clearTimeout(timer);
  }, [dictation.state.phase, dictation.state.detail]);
  const alias = chat ? management.preferences[chat.id]?.displayName : null;
  const readiness = !binding ? 'No destination selected' :
    !radioId ? (history.connectionStatus === 'Connected' ? 'Connected · checking radio identity' : radio.snapshot?.status === 'Connecting' ? 'Reconnecting to radio' : 'Radio disconnected') :
    radioId !== binding.radioId ? 'Connected · different radio' :
    chat ? (radioBusy || !history.canSendChannelMessage ? 'Connected · radio busy' : 'Connected · ready') : management.ready ? 'Connected · selected conversation unavailable' :
    management.error ? 'Connected · conversation verification failed' : 'Connected · validating conversation';
  const label = !binding ? 'Choose microphone chat' :
    (alias && alias !== binding.channelName ? alias + ' · ' + binding.channelName : binding.channelName) +
      ' · Ch ' + binding.channelIndex;
  const detail = audioDetail || (dictation.state.detail && brief ? dictation.state.detail :
    !loadDone ? 'Loading settings…' : !loaded ? 'Protected settings unavailable' :
    readiness);
  const microphone = {
    label, detail: quickBusy ? 'Submitting quick message…' : detail, phase: quickBusy ? 'submitting' : dictation.state.phase, level: dictation.state.level, active: dictation.active || quickBusy,
    needsDestination: !binding || !chat,
    onPress: () => {
      if (dictation.state.phase === 'listening') {dictation.confirm().catch(() => undefined); return;}
      if (dictation.active || quickRef.current || quickConfirmation.current || microphoneIntent.current || !destination?.isCurrent()) return;
      microphoneIntent.current = true;
      const attempt = ++microphoneAttempt.current;
      const captured = destination;
      const owner = speechOwner.current;
      setAudioDetail('');
      convoySpeechPolicy.setCapture(owner, true);
      const current = () => alive.current && microphoneAttempt.current === attempt &&
        captured.isCurrent() && AppState.currentState === 'active';
      const start = async () => {
        // Native ownership is authoritative, including manually started speech.
        // Never interrupt critical output, and never start after failed stop.
        const status = await nativeSpeech.getStatus();
        if (!current()) return;
        if (convoySpeechPolicy.hasOrdinaryPlayback() || status.speaking) {
          const stopped = await nativeSpeech.stopOrdinary();
          if (!current()) return;
          if (!stopped) {setAudioDetail('Speech output is busy. Tap the microphone again when it is ready.'); return;}
        }
        if (current()) await dictation.start();
      };
      start().catch(() => {
        if (current()) setAudioDetail('Audio ownership could not be checked. Nothing sent.');
      }).finally(() => {
        microphoneIntent.current = false;
        convoySpeechPolicy.setCapture(owner, false);
      });
    },
    onCancel: () => {microphoneAttempt.current++; dictation.cancel();},
  };
  const select = (candidate: ChatConfiguration) => {
    const next = bindingFor(candidate, management.preferences);
    if (!next || !management.ready || radio.getChatRadio() !== next.radioId ||
        radio.getChatSessionEpoch() !== epoch || management.busy || management.radioBusy) return;
    quickConfirmation.current = null;
    microphoneAttempt.current++;
    setAudioDetail('');
    dictation.cancel();
    persist({microphone: next}).catch(() => undefined);
  };
  const radioPanel = <View style={styles.panel}>
    <Text style={styles.label}>Microphone destination</Text>
    <Text style={styles.label}>{label}</Text>
    <Text accessibilityLiveRegion="polite" style={styles.detail}>{readiness}</Text>
    <Choice label="Refresh verified conversations" disabled={!radioId || busy || radioBusy} onPress={() => {refresh().catch(() => undefined);}} />
    {!!error && <Text accessibilityLiveRegion="polite" style={styles.detail}>{error}</Text>}
    <Text style={styles.detail}>Tap to listen offline. Silence or a second tap submits final recognised speech. Cancel before submission.</Text>
    <Text style={styles.detail}>Radio acceptance is not peer delivery. This selection does not grant convoy membership or change Radio drafts.</Text>
    {!!management.error && <Text style={styles.detail}>{management.error}</Text>}
    {!radioId ? <Text style={styles.detail}>Connect your radio in the existing Radio connection settings, then return here.</Text> : null}
    {management.ready ? management.chats.flatMap(candidate => {
      const next = bindingFor(candidate, management.preferences);
      return next ? [<Choice key={candidate.id} label={management.preferences[candidate.id]?.displayName || candidate.name}
        detail={'Channel ' + candidate.slot + ' · ' + candidate.name} selected={bindingMatches(binding, next)}
        disabled={!loaded || saving || busy || radioBusy} onPress={() => select(candidate)} />] : [];
    }) : <Text style={styles.detail}>{radioId ? 'Conversations are checked automatically. If verification fails, use Refresh verified conversations.' : 'Saved selection is retained. Reconnect the original radio.'}</Text>}
    <Text style={styles.label}>Incoming message display</Text>
    <Text style={styles.detail}>Only newly received messages locally associated with the selected microphone chat. Sender identity is unverified; all messages remain in Radio history.</Text>
    {OVERLAY_DURATIONS_MS.map(value => <Choice key={value} label={(value / 1000) + ' seconds'} selected={duration === value} disabled={!loaded || saving} onPress={() => {persist({messageOverlayDurationMs: value}).catch(() => undefined);}} />)}
    <Choice label="Clear microphone destination" disabled={!loaded || saving || !binding} onPress={() => {persist({microphone: null}).catch(() => undefined);}} />
  </View>;
  return React.cloneElement(map, {liveFieldPositions: tracking.positions, overlays: [...(map.props.overlays ?? []), ...navigation.overlays], operationalControls: {
    ...map.props.operationalControls!,
    microphone, trackingSharing: tracking.sharing, settingsPage: page, onSettingsPageChange: changePage,
    verifiedOverviewPanel: <View style={styles.panel}>
      {!overview ? <Text style={styles.detail}>Unavailable: current verified tracking and membership projection required.</Text> : <>
        {overview.members.map(member => <Text key={member.id} style={styles.detail}>{member.label}: {member.contact.replace(/-/g, ' ')} · position {member.position}</Text>)}
        {overview.members.length === 0 ? <Text style={styles.detail}>No other authorised members.</Text> : null}
        {overview.gaps.map(gap => <Text key={JSON.stringify([gap.aheadId, gap.behindId])} style={styles.detail}>{gap.aheadId} – {gap.behindId}: {gap.decision.state} {gap.estimatedMeters !== null ? '· approx. ' + Math.round(gap.estimatedMeters) + ' m' : '· separation unavailable'}</Text>)}
        {map.props.operationalControls?.onChangeFormationGapThresholds ? [[300, 600], [600, 1000], [1000, 1800]].map(([caution, critical]) => <Choice key={caution} label={'Gap thresholds: ' + caution + ' / ' + critical + ' m'} selected={verifiedInput?.formation.cautionGapMeters === caution && verifiedInput?.formation.criticalGapMeters === critical} onPress={() => map.props.operationalControls?.onChangeFormationGapThresholds?.(caution, critical)} />) : null}
        <Text style={styles.detail}>Contact reflects authenticated updates, not guaranteed radio reachability. Gap status requires fresh positions and known accuracy.</Text>
      </>}
    </View>,
    informationalQuickMessages: <View style={styles.panel}>
      <Text style={styles.detail}>To {label}. Ordinary, unverified requests; not emergency dispatch.</Text>
      {INFORMATIONAL_QUICK_MESSAGES.map(item => <Choice key={item.label} label={item.label} disabled={!destination || quickBusy || dictation.active} onPress={() => requestQuickMessage(item)} />)}
      {!!quickDetail && <Text style={styles.detail} accessibilityLiveRegion="polite">{quickDetail}</Text>}
    </View>,
    incomingMessageOverlay: incoming && scopeReady && foreground && !dictation.active && !quickBusy && page === null ?
      <View style={styles.incoming} accessibilityLiveRegion="polite">
        <Text style={styles.label} numberOfLines={1}>{incoming.conversation} · {new Date(incoming.receivedAtMs).toLocaleTimeString()}</Text>
        <Text style={styles.detail}>{incoming.sender} · Informational only</Text>
        <ScrollView style={styles.incomingText} nestedScrollEnabled>
          <Text style={styles.label}>{incoming.text}</Text>
        </ScrollView>
        <View style={styles.incomingActions}>
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Dismiss incoming message" onPress={() => {incomingRef.current = null; setIncoming(null);}} style={styles.incomingAction}><Text style={styles.label}>Dismiss</Text></TouchableOpacity>
          {binding && map.props.operationalControls?.onOpenConversation ? <TouchableOpacity accessibilityRole="button" accessibilityLabel="Open associated Radio conversation" onPress={() => {
            const state = live.current;
            const scope = bindingScope(binding);
            if (!alive.current || !state.loaded || savingRef.current || state.page !== null ||
                AppState.currentState !== 'active' || dictationActive.current || microphoneIntent.current || quickRef.current ||
                incomingRef.current !== incoming || !bindingMatches(binding, selectedRef.current) ||
                !bindingMatches(binding, state.binding) || state.chat?.id !== binding.configurationId ||
                state.epoch !== epoch || state.radio.getChatRadio() !== binding.radioId ||
                state.radio.getChatSessionEpoch() !== epoch || state.history.connectionStatus !== 'Connected' ||
                !state.history.messageHistoryAvailable || state.history.messagePersistenceStatus !== 'ready' ||
                !state.history.channelMessages.some(message => message.id === incoming.id &&
                  message.direction === 'received' && message.conversation?.provenance === 'local-observation' &&
                  equalScope(scope, message.conversation))) return;
            incomingRef.current = null;
            setIncoming(null);
            map.props.operationalControls?.onOpenConversation?.(scope);
          }} style={styles.incomingAction}><Text style={styles.label}>Open chat</Text></TouchableOpacity> : null}
        </View>
      </View> : null,
    waypointSavingEnabled: navigation.canSave,
    onSelectDestination: destinationPanel ? coordinate => {setSelectedDestination(coordinate); changePage('navigation');} : undefined,
    navigationSummary: map.props.operationalControls?.navigationSummary || navigation.summary,
    onSaveWaypoint: coordinate => {
      changePage('navigation');
      navigation.save(coordinate).catch(() => undefined);
    },
    preferredMapId: prefs.mapId, preferredOrientation: prefs.orientation,
    settingsSaving: saving,
    onMapPreference: id => {persist({mapId: id}).catch(() => undefined);},
    onOrientationPreference: orientation => {persist({orientation}).catch(() => undefined);},
    settingsPanels: {
      radio: radioPanel, speech: <VoiceAudioSettings />, offline: <MapPackCatalogPanel />,
      gps: <><DeviceGpsSettingsPanel />{tracking.panel}</>,
      navigation: <>{destinationPanel?.(selectedDestination, navigation.save, navigation.canSave, () => changePage(null))}{navigation.panel}{tripPanel}</>,
      convoy: <View style={styles.panel}><Text style={styles.label}>Travel groups & vehicle profile</Text><Text style={styles.detail}>Create, join, change or leave a private travel group through Convoy selection. Private-channel participants are not authenticated members.</Text><Text style={styles.detail}>{tracking.sharing ? tracking.sharing.label : 'Vehicle location sharing is off'}</Text></View>,
      display: error ? <Text style={styles.detail}>{error}</Text> : null,
    },
  }});
}
const styles = StyleSheet.create({
  panel: {gap: 10},
  incoming: {flexShrink: 1, padding: 8, gap: 4, backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 10},
  incomingText: {flexShrink: 1},
  incomingActions: {flexDirection: 'row', flexWrap: 'wrap', gap: 8},
  incomingAction: {minHeight: 48, justifyContent: 'center', paddingHorizontal: 8},
  choice: {minHeight: 54, borderWidth: 1, borderColor: colors.border, borderRadius: 9, padding: 12, gap: 4},
  selected: {borderColor: colors.accent, borderWidth: 2},
  label: {color: colors.textPrimary, fontSize: 15, fontWeight: '700'},
  detail: {color: colors.textSecondary, fontSize: 13},
});
