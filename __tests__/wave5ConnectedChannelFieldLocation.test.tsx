import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {AppState, type AppStateStatus} from 'react-native';
import {ConnectedChannelFieldLocation} from '../src/convoy/fieldLocation/ConnectedChannelFieldLocation';
import type {ChannelFieldRadioPort} from '../src/convoy/fieldLocation/ChannelFieldLocationSession';
import {encodeUnverifiedChannelPosition} from '../src/convoy/fieldLocation/channelFieldWire';
import {chatPreferenceStore, defaultChatPreferences} from '../src/radio/chatManagement/chatPreferences';
import type {FieldLocationScope} from '../src/convoy/fieldLocation/fieldLocationScope';
import type {MeshCoreInboundEnvelope} from '../src/meshcore/meshcoreInboundInbox';
import {devicePreferences} from '../src/device/devicePreferences';
import {DEFAULT_DEVICE_PREFERENCES, type DevicePreferences} from '../src/device/devicePreferenceCodec';
import {travelGroupBinding} from '../src/convoy/travelGroup';

const mockConfig = {id: 'a'.repeat(64), radio: 'radio-A', slot: 4, name: 'Field test', privateChannel: true};
const mockScope: FieldLocationScope = {config: mockConfig, epoch: 1, incarnation: 2, revision: 3};
const mockPreferences = {[mockConfig.id]: {...defaultChatPreferences, configuration: mockConfig, incarnation: 2, retired: false}};
const mockManagement = {radio: 'radio-A', sessionEpoch: 1, busy: false, radioBusy: false, ready: true,
  chats: [mockConfig], preferences: mockPreferences, refresh: jest.fn(async () => undefined)};
let mockAddress = 'radio-A';
let mockFixTime = 1800000000000;
const mockConnections = new Set<() => void>();
const mockIncoming = new Set<Parameters<ChannelFieldRadioPort['subscribeMessages']>[0]>();
const mockSend = jest.fn(async (_scope: FieldLocationScope, _text: string, guard: () => boolean) => {
  if (!guard()) throw new Error('Scope invalid');
});
const mockVerify = jest.fn(async () => undefined);
jest.mock('../src/radio/chatManagement/useChatManagement', () => ({useChatManagement: () => mockManagement}));
jest.mock('../src/state/LocationSessionContext', () => ({useOptionalLocationSession: () => ({
  nativeSource: true, status: 'tracking', providerLabel: 'Android GPS',
  latestFix: {latitude: -37.81, longitude: 144.95, timestampMs: mockFixTime, accuracyMeters: 8},
})}));
jest.mock('../src/radio/AppRadioConnectionService', () => ({appRadioConnectionService: {
  getSnapshot: () => ({isWriting: false}),
  verifyFieldLocationCredential: () => mockVerify(),
  captureFieldLocationScope: () => mockScope,
  isFieldLocationScopeCurrent: (scope: FieldLocationScope) => scope.config.radio === mockAddress,
  sendRoutineFieldLocation: (scope: FieldLocationScope, text: string, guard: () => boolean) => mockSend(scope, text, guard),
}}));
jest.mock('../src/meshcore/meshcoreInboundInbox', () => ({meshCoreInboundInbox: {
  pendingCount: () => 0,
  subscribeConfirmed: (listener: Parameters<ChannelFieldRadioPort['subscribeMessages']>[0]) => {
    mockIncoming.add(listener); return () => mockIncoming.delete(listener);
  },
}}));
jest.mock('../src/convoy/fieldLocation/existingPorts', () => ({
  createExistingMeshCoreChannelPort: () => ({
    isConnected: () => true, isPrivateChannel: (index: number) => index === 4,
    currentModem: () => ({spreadingFactor: 9, bandwidthKhz: 125, codingRate: 5}),
    randomBytes: async () => Uint8Array.from(Array(12).fill(17)),
    subscribeConnection: (listener: () => void) => {
      mockConnections.add(listener); return () => mockConnections.delete(listener);
    },
  }),
  readRealAndroidLocation: (view: {latestFix: unknown; status: string}) =>
    ({providerId: 'android-gps', status: view.status, fix: view.latestFix}),
}));

function control(renderer: TestRenderer.ReactTestRenderer, label: string, prop = 'onPress') {
  const node = renderer.root.findAllByProps({accessibilityLabel: label}).find(n => typeof n.props[prop] === 'function');
  if (!node) throw new Error('Missing control ' + label);
  return node;
}

test('both map entry points use explicit private destination consent, exact local scope, and stop on radio change or background', async () => {
  jest.useFakeTimers();
  jest.setSystemTime(mockFixTime);
  const original = AppState.currentState;
  AppState.currentState = 'active';
  const catalogue = jest.spyOn(chatPreferenceStore, 'load').mockResolvedValue(mockPreferences);
  let onAppState: ((state: AppStateStatus) => void) | undefined;
  const stateSubscription = jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    onAppState = listener;
    return {remove: jest.fn()} as ReturnType<typeof AppState.addEventListener>;
  });
  const onPositions = jest.fn();
  let saved: DevicePreferences = {...DEFAULT_DEVICE_PREFERENCES, travelGroup: travelGroupBinding(mockConfig, mockPreferences),
    localVehicle: {name: 'Driver', vehicle: '4WD', callsign: 'CarA', trackingColor: 'blue'}};
  const preferenceSpies = [jest.spyOn(devicePreferences, 'initialize').mockResolvedValue(undefined),
    jest.spyOn(devicePreferences, 'isSupported').mockReturnValue(true), jest.spyOn(devicePreferences, 'getError').mockReturnValue(null),
    jest.spyOn(devicePreferences, 'getSnapshot').mockImplementation(() => saved),
    jest.spyOn(devicePreferences, 'update').mockImplementation(async patch => {saved = {...saved, ...patch};})];
  let renderer!: TestRenderer.ReactTestRenderer;
  try {
    await act(async () => {renderer = TestRenderer.create(<ConnectedChannelFieldLocation onPositions={onPositions} />);});
    const press = async (label: string) => {await act(async () => {control(renderer, label).props.onPress();});};
    expect(control(renderer, 'Start unverified tracking').props.disabled).toBe(true);
    expect(mockConnections.size).toBe(0);
    expect(mockSend).not.toHaveBeenCalled();
    expect(control(renderer, 'Tracking vehicle name', 'onChangeText').props.value).toBe('CarA');
    await press('Selected travel group: Field test · Ch 4');
    await act(async () => {control(renderer, 'Tracking vehicle name', 'onChangeText').props.onChangeText('CarA');});
    expect(control(renderer, 'Start unverified tracking').props.disabled).toBe(true);
    await press('Consent to private-channel position sharing');
    expect(control(renderer, 'Start unverified tracking').props.disabled).toBe(false);
    await press('Start unverified tracking');
    expect(mockVerify).toHaveBeenCalledTimes(1);
    expect(mockConnections.size).toBe(1);
    expect(mockSend).toHaveBeenCalledTimes(1);
    expect(mockSend.mock.calls[0][0]).toEqual(mockScope);
    expect(saved.localVehicle).toEqual({name: 'Driver', vehicle: '4WD', callsign: 'CarA', trackingColor: 'blue'});
    expect(saved.convoy).toBeUndefined();
    expect(mockSend.mock.calls[0][1]).toMatch(/^BMFL2\|/);
    const now = Date.now();
    const text = encodeUnverifiedChannelPosition({session: 'ab'.repeat(12), sequence: 1, issuedAtMs: now,
      latitude: -37.82, longitude: 144.96, claimedLabel: 'CarB'});
    const envelope: MeshCoreInboundEnvelope = {message: {packetType: 'channel', channelIndex: '4', text,
      timestamp: null, pathLength: null, textType: 0, snr: null}, receivedAtMs: now,
      observation: {version: 1, source: 'native-session', origin: 'queued-generation-unknown', radio: mockConfig.radio,
        configurationId: mockConfig.id, configurationName: mockConfig.name, timestamp: null, snr: null, pathLength: null,
        association: {version: 1, evidence: 'post-empty-local-observation', incarnation: 2}}};
    await act(async () => {mockIncoming.forEach(listener => listener({...envelope, observation: undefined}));});
    expect(onPositions).toHaveBeenLastCalledWith([]);
    await act(async () => {mockIncoming.forEach(listener => listener(envelope));});
    expect(onPositions).toHaveBeenLastCalledWith([expect.objectContaining({trust: 'unverified-channel', label: 'CHANNEL · CarB', simulated: false})]);
    await act(async () => {mockAddress = 'radio-B'; [...mockConnections].forEach(listener => listener());});
    expect(mockConnections.size).toBe(0);
    expect(onPositions).toHaveBeenLastCalledWith([]);
    expect(control(renderer, 'Start unverified tracking').props.disabled).toBe(true);
    await act(async () => {jest.advanceTimersByTime(120001);});
    expect(mockSend).toHaveBeenCalledTimes(1);
    mockAddress = 'radio-A'; mockFixTime = Date.now();
    await act(async () => {renderer.update(<ConnectedChannelFieldLocation onPositions={onPositions} />);});
    await press('Consent to private-channel position sharing');
    await press('Start unverified tracking');
    expect(mockConnections.size).toBe(1);
    await act(async () => {AppState.currentState = 'background'; onAppState?.('background');});
    expect(mockConnections.size).toBe(0);
    expect(mockIncoming.size).toBe(0);
    const sends = mockSend.mock.calls.length;
    await act(async () => {jest.advanceTimersByTime(60000);});
    expect(mockSend).toHaveBeenCalledTimes(sends);
  } finally {
    if (renderer) await act(async () => {renderer.unmount();});
    preferenceSpies.forEach(spy => spy.mockRestore());
    catalogue.mockRestore(); stateSubscription.mockRestore();
    AppState.currentState = original; jest.useRealTimers();
  }
});
