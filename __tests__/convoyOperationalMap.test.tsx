import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {AppState, PermissionsAndroid, Platform, TouchableOpacity} from 'react-native';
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
const view = () => <ConvoyOperationalMap map={<ConvoyMap activeConvoyId={null} authorisedMembers={[]} selfFix={null} packCatalog={[]}
  operationalControls={{integratedMicrophone: true, onOpenConvoy: jest.fn()}}/>}/>;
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
  expect(body()).toContain('unavailable');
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
