import React, {useEffect, useRef, useState} from 'react';
import {Linking, ScrollView, StyleSheet, Switch, Text, TouchableOpacity, View} from 'react-native';

import {CarMessagingStatusBanner} from '../components/CarMessagingStatusBanner';
import {SecureDataStatusBanner} from '../components/SecureDataStatusBanner';
import {VoiceReadinessPanel} from '../speech/VoiceReadinessPanel';
import {meshCoreInboundDiagnostics} from '../meshcore/meshcoreInboundDiagnostics';
import {nativeOutboundDiagnostics} from '../meshcore/nativeOutboundDiagnostics';
import {nativeCarMessaging} from '../native/NativeCarMessaging';
import {useCarMessaging} from '../state/CarMessagingContext';
import {useSpeech} from '../state/SpeechContext';
import {colors} from '../theme/colors';
import {NativeRadioSetupScreen} from './NativeRadioSetupScreen';
import {QuickMessageEditor} from '../radio/chatManagement/QuickMessageEditor';
import {chatPreferenceStore, DEFAULT_QUICK_MESSAGES} from '../radio/chatManagement/chatPreferences';
import {RadioQuarantineReview} from './radioMessenger/RadioQuarantineReview';
import {useBushMesh} from '../state/BushMeshContext';
import {DeviceGpsSettingsPanel} from '../components/DeviceGpsSettingsPanel';
import {MapPackCatalogPanel} from '../components/MapPackCatalogPanel';
import {devicePreferences} from '../device/devicePreferences';
import {ConversationVoiceSettings} from '../speech/ConversationVoiceSettings';
import type {RadioConversationScope} from './radioMessenger/messengerModel';

export type RadioSettingsPage = 'hub' | 'radio' | 'connection' | 'quick' | 'notifications' | 'speech' | 'ptt' | 'history' | 'privacy' | 'diagnostics' | 'maps' | 'gps' | 'convoy' | 'display';
export const RADIO_SETTINGS_LABELS: Record<RadioSettingsPage, string> = {hub: 'Application settings', radio: 'Radio & messaging', connection: 'Radio connection', quick: 'Quick messages', notifications: 'Notifications and Android Auto', speech: 'Voice & audio', ptt: 'Voice & audio', history: 'Radio History', privacy: 'Privacy and storage', diagnostics: 'Advanced diagnostics', maps: 'Maps & navigation', gps: 'GPS & vehicle tracking', convoy: 'Convoy management', display: 'Display & appearance'};
export const APPLICATION_SETTINGS_CATEGORIES = [
  ['speech', 'Incoming auto-read, critical alerts, offline voice and microphone'],
  ['radio', 'Connection, quick messages and protected history'],
  ['notifications', 'Android and Android Auto previews and permission'],
  ['maps', 'Verified offline maps; navigation tools in Convoy'],
  ['gps', 'Location preferences and vehicle tracking'],
  ['convoy', 'Membership and private travel groups'],
  ['display', 'Distance units and system display'],
  ['privacy', 'Protected message storage'],
  ['diagnostics', 'Technical radio counters and troubleshooting'],
] as const;

function Section({
  heading,
  detail,
  children,
}: {
  heading: string;
  detail: string;
  children?: React.ReactNode;
}): React.JSX.Element {
  return (
    <View style={styles.section}>
      <Text style={styles.heading}>{heading}</Text>
      <Text style={styles.detail}>{detail}</Text>
      {children}
    </View>
  );
}

/** Presentation only: runtime providers and bridges live above the tab shell. */
export function RadioMessagingSettingsScreen({page = 'hub', onNavigate, onBack, onOpenConvoyManagement, scope}: {scope?: RadioConversationScope; page?: RadioSettingsPage; onNavigate?: (page: RadioSettingsPage) => void; onBack?: () => void; onOpenConvoyManagement?: () => void}): React.JSX.Element {
  if (page === 'connection') return <NativeRadioSetupScreen/>;
  if (page === 'quick') return <GlobalQuickMessages onBack={onBack ?? (() => undefined)}/>;
  if (page === 'history') return <HistoryPage onBack={onBack ?? (() => undefined)}/>;
  if (page === 'hub' || page === 'radio') {
    const entries: readonly (readonly [RadioSettingsPage, string])[] = page === 'hub' ? APPLICATION_SETTINGS_CATEGORIES : [['connection', 'Manage the existing radio connection'], ['quick', 'Edit protected quick message templates'], ['history', 'Review stored radio messages']];
    return <ScrollView key={page} testID="application-settings-scroll" style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">{entries.map(([key, detail]) => <TouchableOpacity key={key} testID={"application-settings-category-" + key} accessibilityRole="button" accessibilityLabel={RADIO_SETTINGS_LABELS[key]} accessibilityHint={detail} style={styles.destination} onPress={() => onNavigate?.(key)}><View style={styles.destinationCopy}><Text style={styles.heading}>{RADIO_SETTINGS_LABELS[key]}</Text><Text style={styles.detail}>{detail}</Text></View><Text style={styles.actionText}>›</Text></TouchableOpacity>)}</ScrollView>;
  }
  if (page === 'speech' || page === 'ptt') return <ScrollView key={page} testID="application-settings-scroll" style={styles.screen} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled"><VoiceAudioSettings scope={scope} /></ScrollView>;
  if (page === 'gps') return <DeviceGpsSettingsPanel showDiagnostics={false} />;
  if (page === 'maps') return <ScrollView testID="application-settings-scroll" style={styles.screen} contentContainerStyle={styles.content}><Section heading="Offline maps" detail="Install verified local maps. Waypoints, trips and route guidance remain in Convoy map controls."/><MapPackCatalogPanel /></ScrollView>;
  if (page === 'display') return <ScrollView testID="application-settings-scroll" style={styles.screen} contentContainerStyle={styles.content}><DistanceUnits /><Section heading="Display" detail="BushMesh follows the system font size. Map orientation and installed-map selection remain in Convoy map settings."><TouchableOpacity accessibilityRole="button" style={styles.action} onPress={() => {Linking.openSettings().catch(() => undefined);}}><Text style={styles.actionText}>Open Android app settings</Text></TouchableOpacity></Section></ScrollView>;
  if (page === 'convoy') return <ScrollView testID="application-settings-scroll" style={styles.screen} contentContainerStyle={styles.content}><Section heading="Convoy & travel groups" detail="Manage authorised membership and private Radio travel groups. The automatic microphone destination and map controls remain in Convoy settings.">{onOpenConvoyManagement && <TouchableOpacity accessibilityRole="button" style={styles.action} onPress={onOpenConvoyManagement}><Text style={styles.actionText}>Open convoy management</Text></TouchableOpacity>}</Section></ScrollView>;
  return <SettingsDetail page={page}/>;
}
function DistanceUnits() {
  const [prefs, setPrefs] = useState(() => devicePreferences.getSnapshot());
  const [error, setError] = useState('');
  useEffect(() => {const sync = () => {setPrefs(devicePreferences.getSnapshot()); setError(devicePreferences.getError() ?? '');}; const unsubscribe = devicePreferences.subscribe(sync); devicePreferences.initialize().then(sync).catch(() => setError('Device preferences unavailable.')); return unsubscribe;}, []);
  return <Section heading="Distance units" detail={'Current: ' + prefs.distanceUnit + '. Applies to supported device readouts.'}>{(['metric', 'imperial'] as const).map(unit => <TouchableOpacity key={unit} accessibilityRole="radio" accessibilityState={{checked: prefs.distanceUnit === unit}} style={[styles.action, prefs.distanceUnit === unit && {borderColor: colors.accent, borderWidth: 2}]} onPress={() => devicePreferences.update({distanceUnit: unit}).catch(() => setError('Unable to save distance units.'))}><Text style={styles.actionText}>{prefs.distanceUnit === unit ? '✓ ' : ''}{unit === 'metric' ? 'Metric · kilometres' : 'Imperial · miles'}</Text></TouchableOpacity>)}{!!error && <Text style={styles.warning}>{error}</Text>}</Section>;
}
export function VoiceAudioSettings({scope}: {scope?: RadioConversationScope} = {}) {
  const {supported, runtimeState, languageTag, errorMessage, radioMessagesEnabled, criticalAlertsEnabled, setRadioMessagesEnabled, setCriticalAlertsEnabled} = useSpeech();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const toggle = async (setter: (value: boolean) => Promise<void>, value: boolean) => {if (pending.current) return; pending.current = true; setBusy(true); try {await setter(value);} finally {pending.current = false; setBusy(false);}};
  return <View style={{gap: 12}}><Section heading="Incoming message auto-read" detail="Each verified chat also has its own auto-read preference and timed speech mute. Use the controls below or the conversation settings. Readback is limited to the matching saved conversation.">
    {supported ? <View style={styles.switchRow}><Text style={styles.switchLabel}>{radioMessagesEnabled ? 'Auto-read on' : 'Auto-read off'}</Text><Switch accessibilityLabel="Global incoming-message auto-read" value={radioMessagesEnabled} disabled={busy || runtimeState === 'loading'} onValueChange={value => {toggle(setRadioMessagesEnabled, value).catch(() => undefined);}}/></View> : <Text style={styles.detail}>Local speech is unavailable in this build.</Text>}
  </Section><Section heading="Conversation voice preferences" detail="Ordinary speech only. A timed mute never changes critical alerts or native notifications."><ConversationVoiceSettings scope={scope} /></Section><Section heading="Critical voice alerts" detail="Separate from ordinary incoming messages. Visual alerts remain active. Speech may be heard by nearby people.">
    {supported && <View style={styles.switchRow}><Text style={styles.switchLabel}>{criticalAlertsEnabled ? 'Critical voice on' : 'Critical voice off'}</Text><Switch accessibilityLabel="Critical voice alerts" value={criticalAlertsEnabled} disabled={busy || runtimeState === 'loading'} onValueChange={value => {toggle(setCriticalAlertsEnabled, value).catch(() => undefined);}}/></View>}
    <Text style={styles.detail}>Voice runtime: {runtimeState}{languageTag ? ' · ' + languageTag : ''}</Text>{errorMessage && <Text style={styles.warning}>{errorMessage}</Text>}
  </Section><Section heading="Offline voice & microphone" detail="Choose an installed offline voice, test playback or set up local dictation. Opening settings never activates the microphone."><VoiceReadinessPanel /></Section></View>;
}
function HistoryPage({onBack}: {onBack: () => void}) {
  const {channelMessages} = useBushMesh();
  return <RadioQuarantineReview messages={channelMessages ?? []} allHistory onBack={onBack}/>;
}
function GlobalQuickMessages({onBack}: {onBack: () => void}) {
  const [values, setValues] = useState<string[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {let active = true; chatPreferenceStore.loadGlobalQuickMessages().then(v => {if (active) setValues(v);}).catch(() => {if (active) setFailed(true);}); return () => {active = false;};}, []);
  return values ? <QuickMessageEditor initial={values} defaults={DEFAULT_QUICK_MESSAGES} onSave={v => chatPreferenceStore.saveGlobalQuickMessages(v)} onClose={onBack}/> : <Text style={styles.detail}>{failed ? 'Protected templates could not be loaded. Existing storage retained.' : 'Loading templates…'}</Text>;
}
function NotificationPreviewSetting() {
  const [show, setShow] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {let alive = true; nativeCarMessaging.getNotificationPreview().then(value => {if (alive) setShow(value);}).catch(() => {if (alive) setError(true);}); return () => {alive = false;};}, []);
  return <View><Text style={styles.detail}>Show message text in new Android and Android Auto notifications. Applies globally, including native background reception. Channel labels remain visible.</Text>
    {show !== null && <Switch accessibilityLabel="Show notification message previews" value={show} disabled={busy} onValueChange={value => {setBusy(true); setError(false); nativeCarMessaging.setNotificationPreview(value).then(() => setShow(value)).catch(() => setError(true)).finally(() => setBusy(false));}}/>}
    {error && <Text style={styles.warning}>Notification preview preference could not be loaded or saved.</Text>}
  </View>;
}
function SettingsDetail({page}: {page: RadioSettingsPage}): React.JSX.Element {
  const {supported: carSupported} = useCarMessaging();
  const [inbound, setInbound] = useState(() => meshCoreInboundDiagnostics.snapshot());
  const [outbound, setOutbound] = useState(() => nativeOutboundDiagnostics.snapshot());
  const [settingsError, setSettingsError] = useState(false);

  useEffect(() => {
    const unsubscribeInbound = meshCoreInboundDiagnostics.subscribe(() => {
      setInbound(meshCoreInboundDiagnostics.snapshot());
    });
    const unsubscribeOutbound = nativeOutboundDiagnostics.subscribe(() => {
      setOutbound(nativeOutboundDiagnostics.snapshot());
    });
    return () => {
      unsubscribeInbound();
      unsubscribeOutbound();
    };
  }, []);

  const lastIssue = outbound.events.find(event =>
    event.stage === 'response-timeout' ||
    event.stage === 'firmware-rejected' ||
    event.stage === 'write-failed' ||
    event.stage === 'stop-failed' ||
    event.stage === 'session-disconnected',
  );

  return (
    <ScrollView
      accessibilityLabel="Radio messaging settings content"
      style={styles.screen}
      contentContainerStyle={styles.content}>
      {page === 'notifications' && <Section
        heading="Android Auto & notifications"
        detail="Android Auto read/reply depends on notification permission and compatible device support. Notification permission is separate from local speech and radio delivery.">
        {carSupported ? <CarMessagingStatusBanner /> : (
          <Text style={styles.detail}>Android Auto messaging is unavailable in this build.</Text>
        )}
        {nativeCarMessaging.previewSupported() && <NotificationPreviewSetting/>}
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Open system notification settings"
          style={styles.action}
          onPress={() => {
            setSettingsError(false);
            Linking.openSettings().catch(() => setSettingsError(true));
          }}>
          <Text style={styles.actionText}>Open system app settings</Text>
        </TouchableOpacity>
        {settingsError ? (
          <Text style={styles.warning}>Could not open settings. Use your device settings.</Text>
        ) : null}
      </Section>}
      {page === 'privacy' && <Section
        heading="Message history & privacy"
        detail="MeshCore carrier traffic is not necessarily part of an authorised BushMesh convoy. A private carrier does not prove verified membership.">
        <SecureDataStatusBanner kind="messages" />
      </Section>}
      {page === 'diagnostics' && <Section
        heading="Radio diagnostics"
        detail="Runtime counters are not delivery receipts. GATT confirmation and a matched MeshCore response do not establish peer delivery.">
        <Text style={styles.detail}>
          Commands queued: {outbound.counts['command-queued'] ?? 0}
          {' · GATT callbacks: '}{outbound.counts['gatt-write-confirmed'] ?? 0}
          {' · Matched responses: '}{outbound.counts['response-matched'] ?? 0}
        </Text>
        <Text style={styles.detail}>
          Timeouts: {outbound.counts['response-timeout'] ?? 0}
          {' · Write failures: '}{outbound.counts['write-failed'] ?? 0}
          {' · Firmware rejected: '}{outbound.counts['firmware-rejected'] ?? 0}
        </Text>
        <Text style={styles.detail}>
          Inbound persisted: {inbound.counts.persisted ?? 0}
          {' · History visible: '}{inbound.counts['history-visible'] ?? 0}
          {' · Duplicates: '}{inbound.counts.duplicate ?? 0}
        </Text>
        <Text style={styles.detail}>
          Drain errors: {inbound.counts['drain-error'] ?? 0}
          {' · Storage errors: '}{inbound.counts['persistence-error'] ?? 0}
        </Text>
        {lastIssue ? (
          <Text style={styles.warning}>
            Last native issue: {lastIssue.stage}{lastIssue.reason ? ' / ' + lastIssue.reason : ''}
          </Text>
        ) : null}
      </Section>}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {flex: 1, backgroundColor: colors.background},
  content: {padding: 16, paddingBottom: 32, gap: 12},
  destination: {minHeight: 64, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: colors.surface, borderRadius: 14, padding: 16},
  destinationCopy: {flex: 1, gap: 4},
  switchLabel: {flex: 1, color: colors.textPrimary, fontSize: 15},
  switchRow: {flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48},
  section: {backgroundColor: colors.surface, borderColor: colors.border,
    borderWidth: 1, borderRadius: 14, padding: 12, gap: 8},
  heading: {color: colors.textPrimary, fontSize: 16, fontWeight: '800'},
  detail: {color: colors.textSecondary, fontSize: 14, lineHeight: 20},
  warning: {color: colors.warning, fontSize: 12, lineHeight: 18},
  action: {minHeight: 48, borderRadius: 10, borderWidth: 1,
    borderColor: colors.border, justifyContent: 'center', paddingHorizontal: 12},
  actionText: {color: colors.accent, fontSize: 13, fontWeight: '800'},
});
