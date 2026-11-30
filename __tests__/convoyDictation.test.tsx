
import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {AppState, PermissionsAndroid, Platform} from 'react-native';
import {useDictation, type DictationDestination, type Dictation} from '../src/speech/VoiceComposerControls';
import {nativeSpeechRecognition, type NativeSpeechRecognitionResult} from '../src/native/NativeSpeechRecognition';
import {nativeSpeech} from '../src/native/NativeSpeech';

const result: NativeSpeechRecognitionResult = {text: 'Track is clear', confidence: .9, durationMs: 1000, alternatives: []};
let tree: TestRenderer.ReactTestRenderer;
let hook: Dictation;
let os: string;
let resolve!: (r: NativeSpeechRecognitionResult) => void;
let reject!: (e: Error) => void;
let event: Parameters<typeof nativeSpeechRecognition.subscribeSessionState>[0] | undefined;
let level: Parameters<typeof nativeSpeechRecognition.subscribeAudioLevel>[0] | undefined;
let valid = true;
let destination: DictationDestination;
let submit: jest.Mock;
let prepare: jest.Mock;

function Harness({selected, visible = true}: {selected: DictationDestination; visible?: boolean}) {
  hook = useDictation(selected, visible);
  return null;
}
beforeEach(async () => {
  os = Platform.OS;
  Object.defineProperty(Platform, 'OS', {configurable: true, value: 'android'});
  AppState.currentState = 'active';
  valid = true;
  const pending = new Promise<NativeSpeechRecognitionResult>((yes, no) => {resolve = yes; reject = no;});
  jest.spyOn(nativeSpeechRecognition, 'supportsHeldRecognition').mockReturnValue(true);
  jest.spyOn(nativeSpeechRecognition, 'getStatus').mockResolvedValue({supported: true, listening: false, apiLevel: 36, reason: null});
  jest.spyOn(nativeSpeech, 'getStatus').mockResolvedValue({initialized: true, initializing: false, failed: false, languageTag: 'en-AU', recognitionLocale: 'en-AU', criticalAlertsEnabled: false, radioMessagesEnabled: false});
  jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(true);
  jest.spyOn(nativeSpeechRecognition, 'recognizeHeld').mockReturnValue(pending);
  jest.spyOn(nativeSpeechRecognition, 'finishHeld').mockResolvedValue(true);
  jest.spyOn(nativeSpeechRecognition, 'subscribeSessionState').mockImplementation(listener => {event = listener; return () => {event = undefined;};});
  jest.spyOn(nativeSpeechRecognition, 'subscribeAudioLevel').mockImplementation(listener => {level = listener; return () => {level = undefined;};});
  submit = jest.fn(async (_text: string, guard: () => boolean) => guard() ? 'Radio accepted · peer delivery not confirmed.' : 'Nothing sent.');
  prepare = jest.fn(async () => undefined);
  destination = {key: 'room-one', isCurrent: () => valid, draft: jest.fn(() => 'Existing'), editDraft: jest.fn(), autoSubmit: {prepare, submit}};
  await act(async () => {tree = TestRenderer.create(<Harness selected={destination}/>);});
});
afterEach(async () => {
  await act(async () => {tree.unmount();});
  jest.restoreAllMocks();
  Object.defineProperty(Platform, 'OS', {configurable: true, value: os});
  AppState.currentState = 'active';
});
async function start() {
  await act(async () => {hook.start().catch(() => undefined);});
  const calls = (nativeSpeechRecognition.recognizeHeld as jest.Mock).mock.calls;
  return calls[0]?.[1] as string;
}
async function listening(id: string) {
  await act(async () => {
    event?.({supported: true, listening: true, apiLevel: 36, reason: null, requestId: id, phase: 'listening'});
    level?.({requestId: 'wrong-turn', rmsDb: 10});
  });
}
test('native final result after natural speech end sends exactly once without tick, draft or keyboard', async () => {
  const id = await start();
  expect(prepare).toHaveBeenCalledTimes(1);
  await listening(id);
  expect(hook.state.phase).toBe('listening');
  expect(hook.state.level).toBeNull();
  await act(async () => {level?.({requestId: id, rmsDb: 8});});
  expect(hook.state.level).toBeGreaterThan(0);
  expect(submit).not.toHaveBeenCalled();
  await act(async () => {resolve(result); resolve(result);});
  expect(submit).toHaveBeenCalledTimes(1);
  expect(submit).toHaveBeenCalledWith(result.text, expect.any(Function));
  expect(destination.editDraft).not.toHaveBeenCalled();
  expect(hook.state.phase).toBe('idle');
  expect(hook.state.detail).toMatch(/peer delivery not confirmed/);
});
test('second tap ends recognition once, waits for final result, then submits', async () => {
  const id = await start();
  await listening(id);
  await act(async () => {await hook.confirm(); await hook.confirm();});
  expect(nativeSpeechRecognition.finishHeld).toHaveBeenCalledTimes(1);
  expect(nativeSpeechRecognition.finishHeld).toHaveBeenCalledWith(id, false);
  expect(submit).not.toHaveBeenCalled();
  await act(async () => {resolve(result);});
  expect(submit).toHaveBeenCalledTimes(1);
});
test('cancellation, stale binding and late final results cannot submit', async () => {
  const id = await start();
  await listening(id);
  await act(async () => {hook.cancel();});
  expect(nativeSpeechRecognition.finishHeld).toHaveBeenCalledWith(id, true);
  valid = false;
  await act(async () => {resolve(result);});
  expect(submit).not.toHaveBeenCalled();
});
test('destination change invalidates a late final callback even if native stop is delayed', async () => {
  await start();
  await act(async () => {tree.update(<Harness selected={{...destination, key: 'room-two'}}/>);});
  await act(async () => {resolve(result);});
  expect(submit).not.toHaveBeenCalled();
});
test('foreground loss invalidates a late final callback', async () => {
  await start();
  AppState.currentState = 'background';
  await act(async () => {resolve(result);});
  expect(submit).not.toHaveBeenCalled();
});
test('permission denied or no offline model cannot send', async () => {
  jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(false);
  jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue(PermissionsAndroid.RESULTS.DENIED);
  await start();
  expect(nativeSpeechRecognition.recognizeHeld).not.toHaveBeenCalled();
  expect(submit).not.toHaveBeenCalled();
  expect(hook.state.detail).toMatch(/permission denied/);
});
test('native busy/playback or language error does not transmit', async () => {
  await start();
  await act(async () => {reject(new Error('Microphone or speech output is busy.'));});
  expect(submit).not.toHaveBeenCalled();
  expect(hook.state.phase).toBe('error');
});
test('a final result with no recognised text is never submitted', async () => {
  await start();
  await act(async () => {resolve({...result, text: ' '});});
  expect(submit).not.toHaveBeenCalled();
});
test('navigation invalidates guard during journal preparation before RF', async () => {
  let guard!: () => boolean;
  let complete!: (text: string) => void;
  submit.mockImplementationOnce((_text, check) => {guard = check; return new Promise<string>(done => {complete = done;});});
  await start();
  await act(async () => {resolve(result);});
  expect(guard()).toBe(true);
  await act(async () => {tree.update(<Harness selected={destination} visible={false}/>);});
  expect(guard()).toBe(false);
  await act(async () => {complete('Nothing sent.');});
  expect(submit).toHaveBeenCalledTimes(1);
});
