import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {Alert, AppState, PermissionsAndroid, Platform, TouchableOpacity} from 'react-native';
import {ConvoyOperationalMap} from '../src/convoy/ConvoyOperationalMap';
import {ConvoyMap} from '../src/maps/ConvoyMap';
import {devicePreferences} from '../src/device/devicePreferences';
import {DEFAULT_DEVICE_PREFERENCES, type DevicePreferences} from '../src/device/devicePreferenceCodec';
import {chatPreferenceStore, defaultChatPreferences, type ChatPreferenceSnapshot, type ChatConfiguration} from '../src/radio/chatManagement/chatPreferences';
import {nativeSpeechRecognition, type NativeSpeechRecognitionResult} from '../src/native/NativeSpeechRecognition';
import {nativeSpeech} from '../src/native/NativeSpeech';
import {ChatOperationError} from '../src/radio/chatManagement/chatInvitations';
import type {BushMeshChannelMessage, BushMeshDurableChannelMessageInput} from '../src/state/BushMeshContext';

const alpha: ChatConfiguration = {id: 'a'.repeat(64), radio: 'radio-a', slot: 1, name: 'Alpha', privateChannel: true};
const bravo: ChatConfiguration = {id: 'b'.repeat(64), radio: 'radio-a', slot: 2, name: 'Bravo', privateChannel: true};
const mockPreferences: ChatPreferenceSnapshot = {
  [alpha.id]: {...defaultChatPreferences, configuration: alpha, incarnation: 1, retired: false, draft: 'Radio draft A'},
  [bravo.id]: {...defaultChatPreferences, configuration: bravo, incarnation: 2, retired: false, draft: 'Radio draft B'},
};
let mockEpoch = 1;
let mockSaved: DevicePreferences;
let mockCatalogue: ChatPreferenceSnapshot;
const mockRefresh = jest.fn(async () => undefined);
const mockManagement = {radio: 'radio-a', sessionEpoch: 1, busy: false, radioBusy: false, ready: true, chats: [alpha, bravo],
  preferences: mockPreferences, refresh: mockRefresh, error: null};
const mockTransmit = jest.fn();
const mockRadio = {
  getChatRadio: () => 'radio-a', getChatSessionEpoch: () => mockEpoch,
  verifyChatConfiguration: jest.fn(async (_chat: ChatConfiguration) => undefined),
  sendVerifiedChat: jest.fn(async (chat: ChatConfiguration, text: string, before: () => Promise<void>, guard: () => boolean) => {
    await before();
    if (!guard()) throw new ChatOperationError('stale', 'Changed.');
    mockTransmit(chat, text);
  }),
};
const mockHistory = {connectionStatus: 'Connected', canSendChannelMessage: true, messageHistoryAvailable: true, messagePersistenceStatus: 'ready', channelMessages: [] as BushMeshChannelMessage[],
  addDurableChannelMessage: jest.fn(async (_message: BushMeshDurableChannelMessageInput) => true),
  finishDurableSubmission: jest.fn(async (_id: string, _outcome: unknown) => undefined)};
jest.mock('../src/radio/chatManagement/useChatManagement', () => ({useChatManagement: () => mockManagement}));
jest.mock('../src/state/RadioConnectionContext', () => ({useRadioConnection: () => mockRadio}));
jest.mock('../src/state/BushMeshContext', () => ({useBushMesh: () => mockHistory}));

const result: NativeSpeechRecognitionResult = {text: 'Ready to leave', confidence: .9, durationMs: 1000, alternatives: []};
let tree: TestRenderer.ReactTestRenderer | null;
let resolve!: (r: NativeSpeechRecognitionResult) => void;
let os: string;
const mockOpenConversation = jest.fn();
const mockOpenRadio = jest.fn();
const view = () => <ConvoyOperationalMap map={<ConvoyMap activeConvoyId={null} authorisedMembers={[]} selfFix={null} packCatalog={[]}
  operationalControls={{integratedMicrophone: true, onOpenConvoy: jest.fn(), onOpenConversation: mockOpenConversation, onOpenRadio: mockOpenRadio}}/>}/>;
const button = (label: string) => tree!.root.findAllByType(TouchableOpacity).find(node => node.props.accessibilityLabel === label)!;
const press = async (label: string) => {await act(async () => {button(label).props.onPress();});};
const body = () => JSON.stringify(tree!.toJSON());
beforeEach(async () => {
  os = Platform.OS;
  Object.defineProperty(Platform, 'OS', {configurable: true, value: 'android'});
  AppState.currentState = 'active';
  jest.clearAllMocks();
  mockEpoch = 1;
  mockHistory.channelMessages = [];
  mockSaved = {...DEFAULT_DEVICE_PREFERENCES};
  mockCatalogue = mockPreferences;
  mockManagement.preferences = mockPreferences;
  mockManagement.sessionEpoch = 1;
  jest.spyOn(devicePreferences, 'initialize').mockResolvedValue(undefined);
  jest.spyOn(devicePreferences, 'isSupported').mockReturnValue(true);
  jest.spyOn(devicePreferences, 'getError').mockReturnValue(null);
  jest.spyOn(devicePreferences, 'getSnapshot').mockImplementation(() => mockSaved);
  jest.spyOn(devicePreferences, 'update').mockImplementation(async patch => {mockSaved = {...mockSaved, ...patch};});
  jest.spyOn(chatPreferenceStore, 'load').mockImplementation(async () => mockCatalogue);
  jest.spyOn(nativeSpeechRecognition, 'supportsHeldRecognition').mockReturnValue(true);
  jest.spyOn(nativeSpeechRecognition, 'getStatus').mockResolvedValue({supported: true, listening: false, apiLevel: 36, reason: null});
  jest.spyOn(nativeSpeech, 'getStatus').mockResolvedValue({initialized: true, initializing: false, failed: false, languageTag: 'en-AU', recognitionLocale: 'en-AU', criticalAlertsEnabled: false, radioMessagesEnabled: false});
  jest.spyOn(PermissionsAndroid, 'check').mockResolvedValue(true);
  const pending = new Promise<NativeSpeechRecognitionResult>(done => {resolve = done;});
  jest.spyOn(nativeSpeechRecognition, 'recognizeHeld').mockReturnValue(pending);
  jest.spyOn(nativeSpeechRecognition, 'finishHeld').mockResolvedValue(true);
  await act(async () => {tree = TestRenderer.create(view());});
});
afterEach(async () => {
  if (tree) await act(async () => {tree!.unmount();});
  tree = null;
  jest.restoreAllMocks();
  Object.defineProperty(Platform, 'OS', {configurable: true, value: os});
  AppState.currentState = 'active';
});
async function chooseBravo() {
  await press('Convoy microphone');
  expect(body()).toContain('Microphone destination');
  expect(nativeSpeechRecognition.recognizeHeld).not.toHaveBeenCalled();
  expect(mockOpenRadio).not.toHaveBeenCalled();
  expect(mockOpenConversation).not.toHaveBeenCalled();
  await press('Bravo');
  expect(mockSaved.convoy?.microphone).toMatchObject({configurationId: bravo.id, radioId: bravo.radio, incarnation: 2});
  await press('Back to Convoy settings');
  await press('Close Convoy settings');
  expect(body()).toContain('Bravo · Ch 2');
}
test('select, persist, reopen, dictate and submit to Bravo without modifying Alpha or any draft', async () => {
  await chooseBravo();
  await act(async () => {tree!.unmount(); tree = null;});
  await act(async () => {tree = TestRenderer.create(view());});
  expect(body()).toContain('Bravo · Ch 2');
  await press('Convoy microphone');
  expect(mockRadio.verifyChatConfiguration).toHaveBeenCalledWith(bravo);
  expect(nativeSpeechRecognition.recognizeHeld).toHaveBeenCalledTimes(1);
  await act(async () => {resolve(result);});
  expect(mockTransmit).toHaveBeenCalledTimes(1);
  expect(mockTransmit).toHaveBeenCalledWith(bravo, result.text);
  expect(mockHistory.addDurableChannelMessage).toHaveBeenCalledWith(expect.objectContaining({
    channelIndex: '2', channelName: 'Bravo', text: result.text, status: 'pending',
    conversation: expect.objectContaining({radioId: bravo.radio, channelGeneration: 'config:2:' + bravo.id}),
  }));
  expect(mockHistory.finishDurableSubmission).toHaveBeenCalledWith(expect.any(String), {status: 'accepted'});
  expect(body()).toContain('peer delivery not confirmed');
  expect(body()).not.toContain('Carrier message draft');
  expect(mockOpenRadio).not.toHaveBeenCalled();
  expect(mockOpenConversation).not.toHaveBeenCalled();
  expect(mockPreferences[alpha.id].draft).toBe('Radio draft A');
  expect(mockPreferences[bravo.id].draft).toBe('Radio draft B');
});
test('new incarnation during a recording cancels rather than silently rebinding to another chat', async () => {
  await chooseBravo();
  await press('Convoy microphone');
  mockCatalogue = {...mockPreferences, [bravo.id]: {...mockPreferences[bravo.id], incarnation: 3}};
  mockManagement.preferences = mockCatalogue;
  await act(async () => {tree!.update(view());});
  await act(async () => {resolve(result);});
  expect(mockTransmit).not.toHaveBeenCalled();
  expect(mockHistory.addDurableChannelMessage).not.toHaveBeenCalled();
  expect(body()).toContain('selected conversation unavailable');
});

test('scoped incoming overlay dismisses once, ignores the other conversation and does not replay during capture', async () => {
  await chooseBravo();
  const receive = (chat: ChatConfiguration, incarnation: number, id: string, text: string): BushMeshChannelMessage => ({
    id, text, channelIndex: String(chat.slot), channelName: chat.name, direction: 'received', status: 'confirmed',
    createdAt: new Date(Date.now()).toISOString(),
    conversation: {version: 1, provenance: 'local-observation', radioId: chat.radio,
      channelIndex: String(chat.slot), channelName: chat.name, channelGeneration: 'config:' + incarnation + ':' + chat.id},
  });
  // Reception must occur strictly after the selected scope became ready.
  await act(async () => {await new Promise<void>(done => setTimeout(done, 20));});
  const unrelated = receive(alpha, 1, 'alpha-notice', 'Unrelated Alpha message');
  const notice = receive(bravo, 2, 'bravo-notice', 'Bravo incoming message');
  mockHistory.channelMessages = [unrelated, notice];
  await act(async () => {tree!.update(view());});
  expect(body()).toContain('Bravo incoming message');
  expect(body()).toContain('Sender unverified');
  expect(body()).not.toContain('Unrelated Alpha message');
  await press('Dismiss incoming message');
  await act(async () => {tree!.update(view());});
  expect(body()).not.toContain('Bravo incoming message');
  await press('Convoy microphone');
  mockHistory.channelMessages = [...mockHistory.channelMessages, receive(bravo, 2, 'capture-notice', 'No overlay during capture')];
  await act(async () => {tree!.update(view());});
  expect(body()).not.toContain('No overlay during capture');
  await act(async () => {resolve(result);});
  expect(body()).not.toContain('No overlay during capture');
  expect(mockTransmit).toHaveBeenCalledWith(bravo, result.text);
});

function incomingMessage(id: string, text = id): BushMeshChannelMessage {
  return {id, text, channelIndex: '2', channelName: 'Bravo', direction: 'received', status: 'confirmed',
    createdAt: new Date(Date.now()).toISOString(),
    conversation: {version: 1, provenance: 'local-observation', radioId: bravo.radio,
      channelIndex: '2', channelName: 'Bravo', channelGeneration: 'config:2:' + bravo.id}};
}
async function showNotice(id: string) {
  await act(async () => {await new Promise<void>(done => setTimeout(done, 20));});
  mockHistory.channelMessages = [...mockHistory.channelMessages, incomingMessage(id)];
  await act(async () => {tree!.update(view());});
  expect(body()).toContain(id);
}
test('Open chat is explicit, passes the full associated identity and is single use', async () => {
  await chooseBravo();
  await showNotice('Open Bravo from this receipt');
  const open = button('Open associated Radio conversation').props.onPress;
  await act(async () => {open(); open();});
  expect(mockOpenConversation).toHaveBeenCalledTimes(1);
  expect(mockOpenConversation).toHaveBeenCalledWith({radioId: bravo.radio,
    channelGeneration: 'config:2:' + bravo.id, channelIndex: '2', channelName: 'Bravo'});
  expect(mockOpenRadio).not.toHaveBeenCalled();
  expect(nativeSpeechRecognition.recognizeHeld).not.toHaveBeenCalled();
  expect(mockTransmit).not.toHaveBeenCalled();
});

test('a queued Open chat tap is rejected when the session changes before React renders', async () => {
  await chooseBravo();
  await showNotice('Receipt before radio changed');
  const open = button('Open associated Radio conversation').props.onPress;
  mockEpoch++;
  await act(async () => {open();});
  expect(mockOpenConversation).not.toHaveBeenCalled();
  expect(mockOpenRadio).not.toHaveBeenCalled();
  await act(async () => {tree!.update(view());});
  expect(body()).not.toContain('Receipt before radio changed');
});

test('a queued Open chat tap cannot resurrect a dismissed notice', async () => {
  await chooseBravo();
  await showNotice('Dismissed receipt');
  const open = button('Open associated Radio conversation').props.onPress;
  await press('Dismiss incoming message');
  await act(async () => {open();});
  expect(mockOpenConversation).not.toHaveBeenCalled();
  expect(mockOpenRadio).not.toHaveBeenCalled();
});

test('duration selection survives remount, expires at selected time, and dismissed history never replays', async () => {
  await chooseBravo();
  await press('Convoy settings');
  await press('Radio & microphone');
  await press('4 seconds');
  expect(mockSaved.convoy?.messageOverlayDurationMs).toBe(4000);
  await act(async () => {tree!.unmount(); tree = null;});
  jest.useFakeTimers();
  try {
    await act(async () => {tree = TestRenderer.create(view());});
    await press('Convoy settings');
    await press('Radio & microphone');
    expect(button('4 seconds').props.accessibilityState.selected).toBe(true);
    await press('Back to Convoy settings');
    await press('Close Convoy settings');
    await act(async () => {jest.advanceTimersByTime(20);});
    mockHistory.channelMessages = [incomingMessage('Timed receipt')];
    await act(async () => {tree!.update(view());});
    expect(body()).toContain('Timed receipt');
    await act(async () => {jest.advanceTimersByTime(3999);});
    expect(body()).toContain('Timed receipt');
    await act(async () => {jest.advanceTimersByTime(1);});
    expect(body()).not.toContain('Timed receipt');
    mockHistory.channelMessages = [...mockHistory.channelMessages, incomingMessage('Dismiss before restart')];
    await act(async () => {tree!.update(view());});
    expect(body()).toContain('Dismiss before restart');
    await press('Dismiss incoming message');
    await act(async () => {tree!.unmount(); tree = null;});
    await act(async () => {tree = TestRenderer.create(view());});
    expect(body()).not.toContain('Dismiss before restart');
    expect(body()).not.toContain('Timed receipt');
  } finally {
    if (tree) await act(async () => {tree!.unmount(); tree = null;});
    jest.useRealTimers();
  }
});

test('ordinary native playback must stop before microphone recognition, with no Radio navigation', async () => {
  await chooseBravo();
  const status = await nativeSpeech.getStatus();
  jest.spyOn(nativeSpeech, 'getStatus').mockResolvedValueOnce({...status, speaking: true});
  let stopped!: (value: boolean) => void;
  const pending = new Promise<boolean>(done => {stopped = done;});
  const stop = jest.spyOn(nativeSpeech, 'stopOrdinary').mockReturnValueOnce(pending);
  await press('Convoy microphone');
  expect(stop).toHaveBeenCalledTimes(1);
  expect(nativeSpeechRecognition.recognizeHeld).not.toHaveBeenCalled();
  await act(async () => {stopped(true);});
  expect(nativeSpeechRecognition.recognizeHeld).toHaveBeenCalledTimes(1);
  await act(async () => {resolve(result);});
  expect(mockTransmit).toHaveBeenCalledWith(bravo, result.text);
  expect(mockOpenRadio).not.toHaveBeenCalled();
  expect(mockOpenConversation).not.toHaveBeenCalled();
});

test('a denied ordinary speech stop never interrupts protected audio or starts recognition', async () => {
  await chooseBravo();
  const status = await nativeSpeech.getStatus();
  jest.spyOn(nativeSpeech, 'getStatus').mockResolvedValueOnce({...status, speaking: true});
  jest.spyOn(nativeSpeech, 'stopOrdinary').mockResolvedValueOnce(false);
  const stopAll = jest.spyOn(nativeSpeech, 'stop').mockResolvedValue(true);
  await press('Convoy microphone');
  expect(body()).toContain('Speech output is busy');
  expect(stopAll).not.toHaveBeenCalled();
  expect(nativeSpeechRecognition.recognizeHeld).not.toHaveBeenCalled();
  expect(mockTransmit).not.toHaveBeenCalled();
});

test('opening settings while playback stop is pending invalidates the microphone start', async () => {
  await chooseBravo();
  const status = await nativeSpeech.getStatus();
  jest.spyOn(nativeSpeech, 'getStatus').mockResolvedValueOnce({...status, speaking: true});
  let stopped!: (value: boolean) => void;
  jest.spyOn(nativeSpeech, 'stopOrdinary').mockReturnValueOnce(new Promise<boolean>(done => {stopped = done;}));
  await press('Convoy microphone');
  await press('Convoy settings');
  await press('Close Convoy settings');
  await act(async () => {stopped(true);});
  expect(nativeSpeechRecognition.recognizeHeld).not.toHaveBeenCalled();
  expect(mockTransmit).not.toHaveBeenCalled();
});

const quickCases = [
  ['Regroup', 'Regroup requested.'],
  ['Hazard', 'Hazard reported. Proceed with caution.'],
  ['Stop', 'Stop when safe.'],
  ['Assistance', 'Assistance requested. Please respond.'],
] as const;
test.each(quickCases)('confirmed %s message uses the exact verified ordinary Radio submission', async (label, text) => {
  await chooseBravo();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  await press('Map options');
  await press('Quick Radio messages');
  await press(label);
  expect(alert).toHaveBeenCalledTimes(1);
  expect(alert.mock.calls[0][1]).toContain('Does not dispatch emergency services');
  expect(mockTransmit).not.toHaveBeenCalled();
  const confirm = alert.mock.calls[0][2]!.find(action => action.text === 'Send')!.onPress!;
  await act(async () => {confirm(); confirm();});
  expect(mockTransmit).toHaveBeenCalledTimes(1);
  expect(mockTransmit).toHaveBeenCalledWith(bravo, text);
  expect(mockHistory.addDurableChannelMessage).toHaveBeenCalledWith(expect.objectContaining({
    direction: 'sent', status: 'pending', text, conversation: expect.objectContaining({
      radioId: bravo.radio, channelGeneration: 'config:2:' + bravo.id, channelIndex: '2', channelName: 'Bravo',
    }),
  }));
  expect(mockHistory.finishDurableSubmission).toHaveBeenCalledWith(expect.any(String), {status: 'accepted'});
  expect(body()).toContain('peer delivery not confirmed');
  expect(mockOpenRadio).not.toHaveBeenCalled();
  expect(mockOpenConversation).not.toHaveBeenCalled();
  expect(nativeSpeechRecognition.recognizeHeld).not.toHaveBeenCalled();
});

test('cancelled and stale quick confirmations do not transmit or journal', async () => {
  await chooseBravo();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  await press('Map options');
  await press('Quick Radio messages');
  await press('Hazard');
  const actions = alert.mock.calls[0][2]!;
  await act(async () => {
    actions.find(action => action.text === 'Cancel')!.onPress!();
    actions.find(action => action.text === 'Send')!.onPress!();
  });
  await press('Stop');
  mockEpoch++;
  await act(async () => {alert.mock.calls[1][2]!.find(action => action.text === 'Send')!.onPress!();});
  expect(mockRadio.sendVerifiedChat).not.toHaveBeenCalled();
  expect(mockHistory.addDurableChannelMessage).not.toHaveBeenCalled();
  expect(mockTransmit).not.toHaveBeenCalled();
});

test('quick messages throttle bursts and a journalled uncertain acceptance prevents later retry', async () => {
  await chooseBravo();
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  const clock = Date.now();
  const now = jest.spyOn(Date, 'now').mockReturnValue(clock);
  mockRadio.sendVerifiedChat.mockImplementationOnce(async (_chat, _text, before) => {await before(); throw new Error('timed out');});
  await press('Map options');
  await press('Quick Radio messages');
  const sendQuick = async () => {
    await press('Assistance');
    const actions = alert.mock.calls[alert.mock.calls.length - 1][2]!;
    await act(async () => {actions.find(action => action.text === 'Send')!.onPress!();});
  };
  await sendQuick();
  expect(body()).toContain('Radio acceptance uncertain');
  expect(mockRadio.sendVerifiedChat).toHaveBeenCalledTimes(1);
  expect(mockHistory.finishDurableSubmission).toHaveBeenCalledWith(expect.any(String), {status: 'failed', submissionFailure: {reason: 'timeout'}});
  const recorded = mockHistory.addDurableChannelMessage.mock.calls[0][0];
  mockHistory.channelMessages = [{...recorded, status: 'failed', submissionFailure: {reason: 'timeout'}}];
  await act(async () => {tree!.update(view());});
  await sendQuick();
  expect(body()).toContain('Wait before sending another quick message');
  expect(mockRadio.sendVerifiedChat).toHaveBeenCalledTimes(1);
  now.mockReturnValue(clock + 15001);
  await sendQuick();
  expect(body()).toContain('Submission not completed');
  expect(mockRadio.sendVerifiedChat).toHaveBeenCalledTimes(1);
  expect(mockHistory.addDurableChannelMessage).toHaveBeenCalledTimes(1);
  expect(mockTransmit).not.toHaveBeenCalled();
});
