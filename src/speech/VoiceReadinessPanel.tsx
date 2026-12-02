import React, {useCallback, useEffect, useRef, useState} from 'react';
import {Text, View, TouchableOpacity, StyleSheet, Linking, TextInput, AppState} from 'react-native';
import {nativeSpeechRecognition, type OfflineLanguageInventory} from '../native/NativeSpeechRecognition';
import {nativeSpeech, type VoicePreferences} from '../native/NativeSpeech';
import {colors} from '../theme/colors';
import {useSpeech} from '../state/SpeechContext';
import {DictationRecordingControls, useDictation} from './VoiceComposerControls';
import {downloadFeedback, englishModelChoices, modelLabel} from './offlineRecognitionReadiness';

// Android admits one language probe at a time. Share an outstanding probe
// across panel navigation; defer a different locale until it finishes.
type LanguageReadiness = {model: OfflineLanguageInventory['status']; inventory: OfflineLanguageInventory | null};
let nextSetupRequest = 0;
let languageProbe: {locale: string; promise: Promise<LanguageReadiness>} | null = null;
async function readLanguage(locale: string, current: () => boolean): Promise<LanguageReadiness> {
  while (languageProbe) {
    const pending = languageProbe;
    if (pending.locale === locale) return pending.promise;
    await pending.promise.catch(() => undefined);
    if (!current()) return {model: 'unknown', inventory: null};
  }
  if (!current()) return {model: 'unknown', inventory: null};
  const promise = (async (): Promise<LanguageReadiness> => {
    const inventory = await nativeSpeechRecognition.getLanguageInventory(locale);
    if (!current() && !inventory) return {model: 'unknown', inventory: null};
    return {model: inventory?.status ?? await nativeSpeechRecognition.checkLanguage(locale), inventory};
  })();
  const request = {locale, promise};
  languageProbe = request;
  try {
    return await promise;
  } finally {
    if (languageProbe === request) languageProbe = null;
  }
}

export function VoiceReadinessPanel() {
  const {refresh: refreshSpeech, supported} = useSpeech();
  const [status, setStatus] = useState('Checking local speech…');
  const [prefs, setPrefs] = useState<VoicePreferences | null>(null);
  const [busy, setBusy] = useState(false);
  const [showVoices, setShowVoices] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [permission, setPermission] = useState<boolean | undefined>();
  const [offlineVoice, setOfflineVoice] = useState<boolean | null>(null);
  const [inventory, setInventory] = useState<OfflineLanguageInventory | null>(null);
  const [recognizerAvailable, setRecognizerAvailable] = useState(false);
  const [modelStatus, setModelStatus] = useState<OfflineLanguageInventory['status']>('unknown');
  const [feedback, setFeedback] = useState('');
  const [testTranscript, setTestTranscript] = useState('');
  const [localTestKey] = useState(() => 'speech-settings-test-' + ++nextSetupRequest);
  const localTranscript = useRef(testTranscript);
  localTranscript.current = testTranscript;
  const downloadRequest = useRef<string | null>(null);
  const lifecycle = useRef({generation: 0, mounted: false, busy: false});
  const test = useDictation({
    key: localTestKey, isCurrent: () => lifecycle.current.mounted,
    draft: () => localTranscript.current, editDraft: setTestTranscript,
  }, true, busy);

  // Synchronous admission prevents double taps before React commits disabled.
  // All asynchronous UI changes are fenced to this effect's lifetime.
  const run = useCallback(async (action: (current: () => boolean) => Promise<void>) => {
    const owner = lifecycle.current;
    if (!owner.mounted || owner.busy) return;
    const generation = owner.generation;
    const current = () => owner.mounted && owner.generation === generation;
    owner.busy = true;
    setBusy(true);
    try {
      await action(current);
    } finally {
      if (current()) {
        owner.busy = false;
        setBusy(false);
      }
    }
  }, []);

  const refresh = useCallback(async (current: () => boolean, afterMutation = false) => {
    try {
      const [r, s, p] = await Promise.all([
        nativeSpeechRecognition.getStatus(),
        refreshSpeech(afterMutation),
        nativeSpeech.getVoicePreferences(),
      ]);
      if (!current()) return;
      const locale = p?.locale ?? 'en-AU';
      const readiness = r.supported ? await readLanguage(locale, current) : {model: 'unknown' as const, inventory: null};
      const model = readiness.model;
      if (!current()) return;
      setPrefs(p);
      setRecognizerAvailable(r.supported);
      setPermission(r.permissionGranted);
      setOfflineVoice(s ? s.offlineVoice === true : null);
      setInventory(readiness.inventory);
      setModelStatus(model);
      setStatus((r.supported ? 'On-device recognizer available. ' + locale + ' model: ' +
        modelLabel(model) + '.'
        : r.reason ?? 'Recognition unavailable.') + ' ' +
        (s?.offlineVoice ? 'Offline voice: ' + s.languageTag : supported && !s ? 'Offline voice status unavailable.' : 'Offline English voice unavailable.') + ' Microphone permission: ' + (r.permissionGranted === true ? 'granted' : r.permissionGranted === false ? 'not granted' : 'unknown') + '.' +
        ' Dictation stays on this device.');
    } catch {
      if (current()) {setStatus('Speech status unavailable.'); setRecognizerAvailable(false); setOfflineVoice(null); setPermission(undefined); setModelStatus('unknown'); setInventory(null); setFeedback('Speech readiness could not be checked. Refresh and try again.');}
    }
  }, [refreshSpeech, supported]);

  useEffect(() => {
    const owner = lifecycle.current;
    owner.mounted = true;
    run(refresh).catch(() => undefined);
    const subscription = AppState.addEventListener('change', state => {if (state === 'active') run(refresh).catch(() => undefined);});
    return () => {
      subscription.remove();
      owner.mounted = false;
      owner.generation++;
      owner.busy = false;
      if (downloadRequest.current) nativeSpeechRecognition.stopDownloadObservation(downloadRequest.current).catch(() => undefined);
    };
  }, [refresh, run]);

  const update = (patch: Partial<Pick<VoicePreferences, 'locale' | 'voice' | 'rate'>>) => {
    if (!prefs) return;
    run(async current => {
      try {
        setFeedback('');
        await nativeSpeech.setVoicePreferences({...prefs, voice: prefs.preferredVoice === undefined ? prefs.voice : prefs.preferredVoice, ...patch});
        if (current()) {await refresh(current, true); if (current()) setFeedback('Voice preference saved.');}
      } catch {
        if (current()) setFeedback('Voice preference not saved. Stop speech and try again.');
      }
    }).catch(() => undefined);
  };
  const download = () => {
    if (!prefs) return;
    run(async current => {
      const id = 'setup-download-' + ++nextSetupRequest;
      downloadRequest.current = id;
      setFeedback('Requesting offline model. Internet may be required for this download.');
      const unsubscribe = nativeSpeechRecognition.subscribeModelProgress(progress => {
        if (current() && downloadRequest.current === id && progress.requestId === id) {
          setFeedback('Downloading ' + prefs.locale + ': ' + progress.percent + '%');
        }
      });
      try {
        const outcome = await nativeSpeechRecognition.downloadLanguage(prefs.locale, id);
        if (!current()) return;
        setFeedback(downloadFeedback(outcome));
        await refresh(current);
      } catch {
        if (current()) setFeedback('Model download request failed. Check internet and refresh readiness.');
      } finally {
        unsubscribe();
        if (downloadRequest.current === id) downloadRequest.current = null;
      }
    }).catch(() => undefined);
  };

  const languageName = (locale: string) => ({'en-AU': 'English (Australia)', 'en-GB': 'English (United Kingdom)', 'en-US': 'English (United States)', 'en-CA': 'English (Canada)', 'en-IN': 'English (India)', 'en-NZ': 'English (New Zealand)'} as Record<string, string>)[locale] ?? locale;
  const choice = (label: string, onPress: () => void, selected = false, display = label, unavailable = false) =>
    <TouchableOpacity key={label} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{selected, disabled: busy || test.active || unavailable}} disabled={busy || test.active || unavailable} onPress={onPress} style={[styles.button, selected && styles.selectedButton, (busy || test.active || unavailable) && styles.disabled]}>
      <Text style={[styles.text, selected && styles.selected]}>{selected ? '✓ ' : ''}{display}</Text>
    </TouchableOpacity>;

  const readiness = busy ? 'Checking setup…' : !prefs ? 'Setup unavailable · refresh readiness' : !recognizerAvailable ? 'Unsupported or unavailable' : modelStatus === 'pending' ? 'Download pending' : modelStatus === 'download-required' ? 'Download required' : modelStatus === 'unsupported' ? 'Unsupported language' : permission === false ? 'Permission required' : modelStatus === 'installed' && permission === true ? 'Ready offline' : 'Setup required · check with a local test';
  return <View style={styles.container}><Text style={styles.heading}>Offline voice readiness</Text><Text style={styles.text}>Dictation: {readiness}</Text><Text style={styles.text}>Speaking voice: {offlineVoice === true ? 'Ready offline' : offlineVoice === false ? 'Unavailable' : 'Checking readiness'}</Text>
    {prefs && <>
      <Text style={styles.heading}>Text-to-speech voice and playback</Text><Text style={styles.text}>Selected: {prefs.preferredVoice === null ? 'Automatic English voice' : prefs.voice ?? 'No installed voice'} </Text>
      {prefs.voices.length > 0 && <><Text style={styles.heading}>Speaking speed · {prefs.rate.toFixed(2)}×</Text><View style={styles.row}>{[.85, 1, 1.15].map(rate => choice(rate.toFixed(2) + '×', () => update({rate}), Math.abs(prefs.rate - rate) < .01))}</View>
      {prefs.pitchSupported && typeof prefs.pitch === 'number' && <><Text style={styles.heading}>Voice pitch · {prefs.pitch.toFixed(2)}×</Text><View style={styles.row}>{[.85, 1, 1.15].map(pitch => choice(pitch.toFixed(2) + '× pitch', () => {run(async current => {try {await nativeSpeech.setVoicePitch(pitch); if (current()) await refresh(current, true);} catch {if (current()) setFeedback('Speech pitch not saved. Stop speech and try again.');}}).catch(() => undefined);}, Math.abs((prefs.pitch ?? 1) - pitch) < .01))}</View></>}
      {choice(showVoices ? 'Hide installed voices' : 'Choose installed offline voice', () => setShowVoices(v => !v))}
      {showVoices && <>{choice('Automatic English voice', () => update({voice: null}), prefs.preferredVoice === null)}{prefs.voices.map(v => choice(v.locale + ' · ' + v.name, () => update({voice: v.name}), prefs.voice === v.name, languageName(v.locale) + ' · ' + v.name))}</>}
      {choice('Test offline speech', () => {
        run(async current => {
          try {
            if (!await nativeSpeech.speakOrdinaryAndWait('BushMesh offline speech test.')) throw new Error('Speech unavailable.');
          } catch {
            if (current()) setFeedback('Offline speech test failed.');
          }
        }).catch(() => undefined);
      }, false, 'Test speaking voice', offlineVoice !== true)}</>}
      <Text style={styles.heading}>Dictation language</Text><Text style={styles.text}>Selected: {languageName(prefs.locale)}</Text><View style={styles.row}>{englishModelChoices(inventory, prefs.locale).map(locale => choice(locale, () => update({locale}), prefs.locale === locale, languageName(locale)))}</View>
      <Text style={styles.text}>Australian English is preferred when installed. Select another English model explicitly if needed.</Text>
      {advanced && inventory && <Text style={styles.text}>Installed: {inventory.installed.join(', ') || 'none reported'}{'\n'}Pending: {inventory.pending.join(', ') || 'none reported'}{'\n'}Supported for download: {inventory.downloadable.join(', ') || 'none reported'}{inventory.reason ? '\n' + inventory.reason : ''}</Text>}
      {recognizerAvailable && modelStatus === 'download-required' && choice('Download selected offline model', download)}
      {!!feedback && <Text accessibilityLiveRegion="polite" style={styles.text}>{feedback}</Text>}
      {downloadRequest.current && <TouchableOpacity accessibilityRole="button" onPress={() => {
        const id = downloadRequest.current;
        if (id) nativeSpeechRecognition.stopDownloadObservation(id).catch(() => undefined);
      }} style={styles.button}><Text style={styles.text}>Stop waiting for download</Text></TouchableOpacity>}
      <Text style={styles.heading}>Test microphone</Text><Text style={styles.text}>Local test only. Nothing is transmitted to Radio.</Text>
      {recognizerAvailable && !test.active && choice('Test offline recognition', () => {test.start().catch(() => undefined);}, false, 'Test microphone', modelStatus === 'download-required' || modelStatus === 'pending' || modelStatus === 'unsupported')}
      {test.active && <DictationRecordingControls dictation={test}/>}
      {!test.active && !!test.state.detail && <Text accessibilityLiveRegion="polite" style={styles.text}>{test.state.phase === 'idle' ? 'Recognition returned a local transcript. Nothing transmitted.' : test.state.detail}</Text>}
      <TextInput accessibilityLabel="Local recognition test transcript" value={testTranscript} onChangeText={setTestTranscript} editable={!test.active} multiline placeholder="Local test transcript (editable, never sent)" placeholderTextColor={colors.textSecondary} style={styles.text}/>



    </>}
    {choice('Refresh speech readiness', () => {run(refresh).catch(() => undefined);})}
    {choice(advanced ? 'Hide advanced voice diagnostics' : 'Advanced voice diagnostics', () => setAdvanced(v => !v))}
    {advanced && <Text style={styles.text}>{status}</Text>}
    {(permission === false || advanced) && choice('Open microphone and app settings', () => {
      run(async current => {
        try {await Linking.openSettings();}
        catch {if (current()) setFeedback('Open Android app settings manually.');}
      }).catch(() => undefined);
    })}
  </View>;
}
const styles = StyleSheet.create({container: {gap: 8}, heading: {color: colors.textPrimary, fontSize: 16, fontWeight: '800', marginTop: 10}, text: {color: colors.textSecondary, fontSize: 14, padding: 8}, row: {flexDirection: 'row', flexWrap: 'wrap', gap: 6}, button: {minHeight: 48, justifyContent: 'center', borderColor: colors.border, borderWidth: 1, borderRadius: 10, paddingHorizontal: 6}, selectedButton: {borderColor: colors.accent, borderWidth: 2}, disabled: {opacity: .45}, selected: {color: colors.accent, fontWeight: '700'}});
