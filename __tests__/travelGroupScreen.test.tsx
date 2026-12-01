import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {AppState, TextInput, TouchableOpacity} from 'react-native';
import {TravelGroupScreen} from '../src/convoy/TravelGroupScreen';
import {devicePreferences} from '../src/device/devicePreferences';
import {DEFAULT_DEVICE_PREFERENCES, type DevicePreferences} from '../src/device/devicePreferenceCodec';
import {chatPreferenceStore, defaultChatPreferences, type ChatConfiguration, type ChatPreferenceSnapshot} from '../src/radio/chatManagement/chatPreferences';
import {encodeChatInvite} from '../src/radio/chatManagement/chatInvitations';

const alpha: ChatConfiguration = {id: 'a'.repeat(64), radio: 'radio-a', slot: 1, name: 'Alpha', privateChannel: true};
const mockCatalogue: ChatPreferenceSnapshot = {[alpha.id]: {...defaultChatPreferences, configuration: alpha, incarnation: 2, retired: false}};
const mockManagement = {radio: alpha.radio, sessionEpoch: 1, busy: false, radioBusy: false, ready: true,
  chats: [alpha], preferences: mockCatalogue, refresh: jest.fn(async () => undefined),
  invalidate: jest.fn(), error: null, capacity: {used: 1, total: 8},
  isCurrentRadio: (radio: string) => radio === alpha.radio,
  provision: jest.fn(async (_radio: string, _input: unknown) => alpha)};
const mockRadio = {getChatRadio: () => alpha.radio, getChatSessionEpoch: () => 1,
  verifyChatConfiguration: jest.fn(async (_chat: ChatConfiguration) => undefined)};
jest.mock('../src/radio/chatManagement/useChatManagement', () => ({useChatManagement: () => mockManagement}));
jest.mock('../src/state/RadioConnectionContext', () => ({useRadioConnection: () => mockRadio}));

let saved: DevicePreferences;
let tree: TestRenderer.ReactTestRenderer;
const body = () => JSON.stringify(tree.toJSON());
const press = async (label: string) => {
  const button = tree.root.findAllByType(TouchableOpacity).find(node => node.props.accessibilityLabel === label);
  expect(button).toBeDefined();
  expect(button!.props.disabled).not.toBe(true);
  await act(async () => {button!.props.onPress();});
};
const input = async (label: string, value: string) => {
  const field = tree.root.findAllByType(TextInput).find(node => node.props.accessibilityLabel === label);
  expect(field).toBeDefined();
  await act(async () => {field!.props.onChangeText(value);});
};
beforeEach(async () => {
  AppState.currentState = 'active';
  jest.clearAllMocks();
  saved = {...DEFAULT_DEVICE_PREFERENCES};
  jest.spyOn(devicePreferences, 'initialize').mockResolvedValue(undefined);
  jest.spyOn(devicePreferences, 'isSupported').mockReturnValue(true);
  jest.spyOn(devicePreferences, 'getError').mockReturnValue(null);
  jest.spyOn(devicePreferences, 'getSnapshot').mockImplementation(() => saved);
  jest.spyOn(devicePreferences, 'update').mockImplementation(async patch => {saved = {...saved, ...patch};});
  jest.spyOn(chatPreferenceStore, 'load').mockResolvedValue(mockCatalogue);
  await act(async () => {tree = TestRenderer.create(<TravelGroupScreen/>);});
});
afterEach(async () => {
  await act(async () => {tree.unmount();});
  jest.restoreAllMocks();
});

test('selects an exact private chat, persists local vehicle and deselects without removing channel', async () => {
  await press('Select Alpha');
  expect(saved.travelGroup).toMatchObject({configurationId: alpha.id, radioId: alpha.radio, incarnation: 2});
  expect(mockRadio.verifyChatConfiguration).toHaveBeenCalledWith(alpha);
  expect(body()).toContain('Matched latest verified catalogue');
  expect(body()).toContain('not provided by travel groups');
  await input('Vehicle description', '4WD');
  await press('Save local vehicle profile');
  expect(saved.localVehicle?.vehicle).toBe('4WD');
  await press('Stop using travel group (keep channel)');
  expect(saved.travelGroup).toBeNull();
  expect(saved.localVehicle?.vehicle).toBe('4WD');
  expect(mockManagement.provision).not.toHaveBeenCalled();
});

test('opens the actual protected create and invitation forms', async () => {
  await press('Create named travel group');
  await input('Channel name', 'Alpha');
  await press('Review chat');
  await press('Create chat');
  expect(mockManagement.provision).toHaveBeenCalledWith(alpha.radio, expect.objectContaining({name: 'Alpha'}));
  expect(saved.travelGroup?.configurationId).toBe(alpha.id);
  await press('Join travel group by invitation');
  await input('Private invitation', 'invalid');
  await press('Review chat');
  expect(body()).toContain('Invalid invitation');
  expect(mockManagement.provision).toHaveBeenCalledTimes(1);
  await input('Private invitation', encodeChatInvite({name: 'Bravo', secretHex: 'A'.repeat(32)}));
  await press('Review chat');
  expect(body()).toContain('Confirm chat');
});
