import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {AppState, BackHandler, FlatList, Keyboard, KeyboardAvoidingView, Modal, PermissionsAndroid, Platform, ScrollView, StyleSheet, Text, TouchableOpacity} from 'react-native';
import {RadioScreen} from '../src/screens/RadioScreen';
import {RadioInbox} from '../src/screens/radioMessenger/RadioInbox';
import {RadioChatRoom} from '../src/screens/radioMessenger/RadioChatRoom';
import * as radioImeLayout from '../src/screens/radioMessenger/useRadioImeLayout';
import {equalScope, type ScopedMessage} from '../src/screens/radioMessenger/messengerModel';
import {ViewedConversationProvider} from '../src/app/activeContext/ViewedConversationContext';
import {useBushMesh} from '../src/state/BushMeshContext';
import {useRadioConnection} from '../src/state/RadioConnectionContext';
import {useRadioSession} from '../src/state/RadioSessionContext';
import type {BushMeshChannelMessage} from '../src/state/BushMeshContext';
import {chatPreferenceStore, defaultChatPreferences} from '../src/radio/chatManagement/chatPreferences';
import {ChatOperationError} from '../src/radio/chatManagement/chatInvitations';
import {nativeSpeechRecognition, type NativeSpeechRecognitionResult} from '../src/native/NativeSpeechRecognition';
import {nativeSpeech} from '../src/native/NativeSpeech';
import {SpeechProvider} from '../src/state/SpeechContext';
import {VoiceReadinessPanel} from '../src/speech/VoiceReadinessPanel';
import {RadioMessagingNavigationContext} from '../src/app/shell/RadioMessagingNavigation';
import {meshCoreInboundInbox} from '../src/meshcore/meshcoreInboundInbox';
import {meshCoreInboundMessageId} from '../src/meshcore/meshcoreInboundIdentity';
import type {ParsedChannelMessage} from '../src/meshcore/meshcoreParsers';

jest.mock('../src/state/BushMeshContext', () => ({useBushMesh: jest.fn()}));
jest.mock('../src/state/RadioConnectionContext', () => ({useRadioConnection: jest.fn()}));
jest.mock('../src/state/RadioSessionContext', () => ({useRadioSession: jest.fn()}));
jest.mock('../src/meshcore/nativeOutboundDiagnostics', () => ({
  nativeOutboundDiagnostics: {
    snapshot: () => ({events: [], counts: {}}),
    subscribe: () => () => undefined,
  },
}));
jest.mock('../src/meshcore/meshcoreInboundDiagnostics', () => ({
  meshCoreInboundDiagnostics: {
    record: jest.fn(),
    snapshot: () => ({events: [], counts: {}}),
    subscribe: () => () => undefined,
  },
}));

const channels = [
  {channelIndex: '0', channelName: 'Public', secret: 'Empty / Public'},
  {channelIndex: '1', channelName: 'Private', secret: 'Configured (redacted)'},
];
let connected = true;
let addr: string | null = 'AA:BB:CC:DD';
let activeChannelIndex = '0';
let ready = true;
let restore: 'ready' | 'restoring' | 'error' = 'ready';
let messages: BushMeshChannelMessage[] = [];
const send = jest.fn(async (_index: number, _text: string) => undefined);
const addLocal = jest.fn();
const carrierSwitch = jest.fn();
const chatRadio = 'verified-radio';
const chatConfigs = [
  {id: 'a'.repeat(64), radio: chatRadio, slot: 0, name: 'Public', privateChannel: false},
  {id: 'b'.repeat(64), radio: chatRadio, slot: 1, name: 'Private', privateChannel: true},
];
const listChats = jest.fn(async () => chatConfigs);
const verifiedSend = jest.fn(async (_chat: typeof chatConfigs[number], _text: string) => undefined);
const verifyChat = jest.fn(async () => undefined);

function configure() {
  (useBushMesh as jest.Mock).mockImplementation(() => ({
    connectionStatus: connected ? 'Connected' : 'Disconnected',
    connectedDeviceName: connected ? 'Field Node' : null,
    channels, activeChannelIndex,
    activeChannel: channels.find(c => c.channelIndex === activeChannelIndex) ?? null,
    channelMessages: messages, canSendChannelMessage: ready,
    sendChannelMessage: send,
    addLocalChannelMessage: addLocal,
    setActiveChannelIndex: carrierSwitch,
    messagePersistenceStatus: restore, messagePersistenceError: null,
  }));
  (useRadioConnection as jest.Mock).mockImplementation(() => ({
    snapshot: {connectedDeviceAddress: addr, channels, isWriting: false},
    getChatRadio: () => connected ? chatRadio : null,
    getChatSessionEpoch: () => 1,
    isChatObservationCurrent: () => connected,
    listChatConfigurations: listChats,
    verifyChatConfiguration: verifyChat,
    sendVerifiedChat: verifiedSend,
  }));
  (useRadioSession as jest.Mock).mockReturnValue({
    snapshot: {radioProfile: null, transportReady: false},
  });
}
function Fixture(props: React.ComponentProps<typeof RadioScreen>) {
  return <ViewedConversationProvider><RadioScreen {...props} /></ViewedConversationProvider>;
}
let tree: TestRenderer.ReactTestRenderer;
async function mount(props: React.ComponentProps<typeof RadioScreen> = {}) {
  configure();
  await act(async () => {
    tree = TestRenderer.create(<Fixture {...props} />);
  });
}
async function rerender(props: React.ComponentProps<typeof RadioScreen> = {}) {
  configure();
  await act(async () => {tree.update(<Fixture {...props} />);});
}
function button(label: string) {
  const found = tree.root.findAll(node => node.props.accessibilityLabel === label &&
    typeof node.props.onPress === 'function')[0];
  if (!found) throw new Error('Button not found: ' + label);
  return found;
}
async function press(label: string) {
  await act(async () => {button(label).props.onPress();});
}
async function draft(value: string) {
  const input = tree.root.findAll(node =>
    node.props.accessibilityLabel === 'Carrier message draft' &&
    typeof node.props.onChangeText === 'function')[0];
  if (!input) throw new Error('No message draft');
  await act(async () => {input.props.onChangeText(value);});
}
function asText(value: unknown): string {
  if (Array.isArray(value)) return value.map(asText).join('');
  return typeof value === 'string' || typeof value === 'number'
    ? String(value) : '';
}
function viewText(): string {
  const visible = tree.root.findAllByType('Text' as unknown as React.ElementType)
    .map(node => asText(node.props.children));
  const accessible = tree.root.findAll(node =>
    typeof node.props.accessibilityLabel === 'string')
    .map(node => node.props.accessibilityLabel as string);
  return [...visible, ...accessible].join(' ');
}
async function room(label: string) {await press('Open chat ' + label);}
afterEach(async () => {
  if (tree) await act(async () => {tree.unmount();});
  jest.restoreAllMocks();
});
beforeEach(() => {
  AppState.currentState = 'active';
  connected = true; addr = 'AA:BB:CC:DD'; activeChannelIndex = '0';
  ready = true; restore = 'ready'; messages = [];
  send.mockReset(); send.mockResolvedValue(undefined);
  addLocal.mockClear(); carrierSwitch.mockClear();
  jest.spyOn(chatPreferenceStore, 'rememberConfigurations').mockImplementation(async () => (await chatPreferenceStore.loadState()).entries);
  jest.spyOn(chatPreferenceStore, 'update').mockResolvedValue({});
  listChats.mockReset(); listChats.mockResolvedValue(chatConfigs);
  verifiedSend.mockReset(); verifiedSend.mockResolvedValue(undefined);
  verifyChat.mockClear();
});

test('compact inbox has accessible search, real connection indicator and row menus', async () => {
  await mount();
  expect(viewText()).toContain('Chats');
  expect(viewText()).toContain('Companion connected');
  expect(viewText()).not.toContain('NATIVE OUTBOUND');
  expect(button('New chat')).toBeDefined();
  expect(button('Chat options Public')).toBeDefined();
  const search = tree.root.findAll(node =>
    node.props.accessibilityLabel === 'Search conversations' &&
    typeof node.props.onChangeText === 'function')[0];
  await act(async () => {search.props.onChangeText('priv');});
  expect(button('Open chat Private')).toBeDefined();
  expect(tree.root.findAll(node => node.props.accessibilityLabel ===
    'Open chat Public' && typeof node.props.onPress === 'function')).toHaveLength(0);
});

test('row menu supports local pin and exposes external settings callbacks', async () => {
  const settings = jest.fn(), menu = jest.fn();
  const props = {onOpenChatSettings: settings, onOpenConversationMenu: menu};
  await mount(props);
  await press('Chat options Public');
  expect(menu).toHaveBeenCalledTimes(1);
  await press('Pin chat');
  expect(viewText()).toContain('★');
  await press('Chat options Public');
  await press('Chat details');
  expect(settings).toHaveBeenCalledWith(expect.objectContaining({
    channelIndex: '0', channelName: 'Public',
  }));
});

test('opening a chat does not alter carrier selection or switch operational convoy', async () => {
  activeChannelIndex = '0';
  await mount();
  await room('Private');
  expect(viewText()).toContain('Private');
  expect(tree.root.findAllByType(KeyboardAvoidingView)).toHaveLength(1);
  expect(carrierSwitch).not.toHaveBeenCalled();
  await draft('Send to private only');
  await press('Submit channel text to radio');
  expect(send).toHaveBeenCalledWith(1, 'Send to private only');
  expect(addLocal).toHaveBeenCalledWith(expect.objectContaining({
    channelIndex: '1', direction: 'sent', status: 'accepted',
  }));
  expect(addLocal).not.toHaveBeenCalledWith(expect.objectContaining({
    status: 'confirmed',
  }));
  expect(viewText()).toContain('No peer delivery confirmation');
});

test('two chats retain independent drafts and use their own channel index', async () => {
  await mount();
  await room('Public');
  await draft('Only public');
  await press('Back to chats');
  await room('Private');
  const input = tree.root.findAll(node => node.props.accessibilityLabel ===
    'Carrier message draft' && typeof node.props.onChangeText === 'function')[0];
  expect(input.props.value).toBe('');
  await draft('Only private');
  await press('Back to chats');
  await room('Public');
  const again = tree.root.findAll(node => node.props.accessibilityLabel ===
    'Carrier message draft' && typeof node.props.onChangeText === 'function')[0];
  expect(again.props.value).toBe('Only public');
  expect(carrierSwitch).not.toHaveBeenCalled();
});

test('unscoped encrypted history is quarantined and separately reviewable, including offline', async () => {
  messages = [{
    id: 'legacy', channelIndex: '1', channelName: 'Private',
    direction: 'received', status: 'confirmed',
    text: 'PAST UNKNOWN RADIO', createdAt: '2026-11-24T00:00:00Z',
  }];
  connected = false; addr = null;
  await mount();
  expect(viewText()).toContain('Radio disconnected');
  expect(viewText()).toContain('1 historical message');
  expect(viewText()).not.toContain('PAST UNKNOWN RADIO');
  await press('Review unattributed Radio History');
  expect(viewText()).toContain('PAST UNKNOWN RADIO');
  expect(viewText()).toContain('OWNERSHIP UNPROVEN');
  await press('Back to chats');
  expect(viewText()).not.toContain('PAST UNKNOWN RADIO');
});

test('trusted provenance restores one exact channel without cross-slot history leaks', async () => {
  messages = [{
    id: 'verified-one', channelIndex: '1', channelName: 'Private',
    direction: 'received', status: 'confirmed',
    text: 'SCOPED MESSAGE', createdAt: '2026-11-26T00:00:00Z',
  }, {
    id: 'other', channelIndex: '0', channelName: 'Public',
    direction: 'received', status: 'confirmed',
    text: 'UNOWNED MESSAGE', createdAt: '2026-11-26T00:00:00Z',
  }];
  const scope = {
    radioId: 'AA:BB:CC:DD', channelGeneration: 'verified-gen',
    channelIndex: '1', channelName: 'Private',
  };
  await mount({
    trustedScopes: [scope],
    verifiedMessageOwnership: {'verified-one': scope},
  });
  // The verified scope is distinct from the ephemeral current-session scope.
  // The inbox should show only safely scoped previews, not the other slot.
  expect(viewText()).toContain('1 historical message');
  expect(viewText()).toContain('SCOPED MESSAGE');
  expect(viewText()).not.toContain('UNOWNED MESSAGE');
});

test('oversized UTF-8 payload is blocked even when character count is small', async () => {
  await mount();
  await room('Public');
  await draft('🌲'.repeat(34));
  expect(viewText()).toContain('136/133 UTF-8 bytes');
  expect(button('Submit channel text to radio').props.disabled).toBe(true);
  expect(send).not.toHaveBeenCalled();
});

test('disconnected and reconfigured channel cannot send from a stale room', async () => {
  await mount();
  await room('Public');
  await draft('Do not send');
  connected = false; addr = null;
  await rerender();
  expect(button('Submit channel text to radio').props.disabled).toBe(true);
  expect(viewText()).toContain('Offline');
  expect(send).not.toHaveBeenCalled();
  connected = true; addr = '55:66:77:88';
  await rerender();
  expect(button('Submit channel text to radio').props.disabled).toBe(true);
  expect(viewText()).toContain('Channel configuration or radio identity changed');
});

test('uncertain acceptance never retries automatically; requires explicit acknowledgement', async () => {
  send.mockRejectedValueOnce(new Error('Timed out waiting for PACKET_OK'));
  await mount();
  await room('Public');
  await draft('Possibly delivered');
  await press('Submit channel text to radio');
  expect(send).toHaveBeenCalledTimes(1);
  expect(addLocal).toHaveBeenCalledWith(expect.objectContaining({
    status: 'failed', submissionFailure: {reason: 'timeout'},
  }));
  expect(button('Submit channel text to radio').props.disabled).toBe(true);
  expect(button('Acknowledge uncertain radio submission')).toBeDefined();
  await press('Acknowledge uncertain radio submission');
  expect(button('Submit channel text to radio').props.disabled).toBe(false);
  expect(send).toHaveBeenCalledTimes(1);
});

test('room is virtualized, composer is fixed, and touch controls are 48dp+', async () => {
  await mount();
  await room('Public');
  const lists = tree.root.findAllByType(FlatList);
  expect(lists).toHaveLength(1);
  expect(lists[0].props.inverted).toBe(true);
  expect(typeof lists[0].props.onScroll).toBe('function');
  const back = button('Back to chats');
  const submit = button('Submit channel text to radio');
  expect(StyleSheet.flatten(back.props.style).minHeight).toBeGreaterThanOrEqual(48);
  expect(StyleSheet.flatten(submit.props.style).height).toBeGreaterThanOrEqual(48);
});

test('new chat enters carrier tools through callbacks; no fake channel is created', async () => {
  const create = jest.fn(), join = jest.fn();
  await mount({onCreateChat: create, onJoinChat: join});
  await press('New chat');
  await press('Create channel');
  expect(create).toHaveBeenCalledTimes(1);
  await press('New chat');
  await press('Join channel');
  expect(join).toHaveBeenCalledTimes(1);
  expect(carrierSwitch).not.toHaveBeenCalled();
});

test('restoring history and absent durable storage do not fabricate unread counts', async () => {
  restore = 'restoring';
  await mount();
  expect(viewText()).toContain('Restoring encrypted Radio History');
  expect(viewText()).not.toContain('unread messages');
  restore = 'ready';
  await rerender();
  expect(viewText()).not.toContain('Restoring encrypted Radio History');
});


test('new inbound during a stable mounted radio session appears on the left without sender invention', async () => {
  await mount();
  await room('Private');
  messages = [{
    id: 'fresh-inbound', channelIndex: '1', channelName: 'Private',
    direction: 'received', status: 'confirmed',
    text: 'NEW MESSAGE FROM RADIO', createdAt: new Date().toISOString(),
  }];
  await rerender();
  expect(viewText()).toContain('NEW MESSAGE FROM RADIO');
  expect(viewText()).toContain('sender unavailable');
  await press('Back to chats');
  expect(viewText()).toContain('NEW MESSAGE FROM RADIO');
});

test('offline historical chat opens only with proven radio/channel-generation owner', async () => {
  connected = false; addr = null;
  messages = [{
    id: 'historic', channelIndex: '1', channelName: 'Private',
    direction: 'received', status: 'confirmed',
    text: 'PROVEN HISTORY', createdAt: '2026-11-25T02:00:00Z',
  }];
  const scope = {radioId: 'KNOWN-RADIO', channelGeneration: 'GEN-24',
    channelIndex: '1', channelName: 'Private'};
  await mount({trustedScopes: [scope], verifiedMessageOwnership: {historic: scope}});
  expect(viewText()).toContain('PROVEN HISTORY');
  await room('Private');
  expect(viewText()).toContain('Offline · read-only');
  expect(button('Submit channel text to radio').props.disabled).toBe(true);
  expect(viewText()).toContain('PROVEN HISTORY');
});

test('unread counts and read callback require explicit authoritative input', async () => {
  messages = [{
    id: 'read-evidence', channelIndex: '1', channelName: 'Private',
    direction: 'received', status: 'confirmed',
    text: 'READABLE', createdAt: '2026-11-25T02:00:00Z',
  }];
  const scope = {radioId: 'KNOWN-RADIO', channelGeneration: 'GEN-24',
    channelIndex: '1', channelName: 'Private'};
  const read = jest.fn();
  await mount({
    trustedScopes: [scope],
    verifiedMessageOwnership: {'read-evidence': scope},
    unreadCounts: {['["KNOWN-RADIO","GEN-24","1","Private"]']: 2},
    onConversationRead: read,
  });
  expect(viewText()).toContain('2 unread messages');
  await press('Open chat Private · GEN-24');
  expect(read).toHaveBeenCalledWith(scope, 'read-evidence');
});


test('local history recording failure after PACKET_OK never becomes radio failure', async () => {
  addLocal.mockImplementationOnce(() => {
    throw new Error('Local encrypted persistence failure');
  });
  await mount();
  await room('Public');
  await draft('Radio still accepted');
  await press('Submit channel text to radio');
  expect(send).toHaveBeenCalledTimes(1);
  expect(addLocal).toHaveBeenCalledTimes(1);
  expect(viewText()).toContain('Radio accepted, but local history recording failed');
  expect(viewText()).toContain('Do not resend');
});


test('a proven archived chat survives another radio reusing the slot with a new name', async () => {
  messages = [{
    id: 'old-radio', channelIndex: '1', channelName: 'Old Expedition',
    direction: 'received', status: 'confirmed', text: 'DO NOT MERGE',
    createdAt: '2026-11-20T04:00:00Z',
  }];
  const archived = {
    radioId: 'DIFFERENT-RADIO', channelGeneration: 'old-incarnation',
    channelIndex: '1', channelName: 'Old Expedition',
  };
  await mount({
    trustedScopes: [archived],
    verifiedMessageOwnership: {'old-radio': archived},
  });
  expect(button('Open chat Old Expedition')).toBeDefined();
  expect(button('Open chat Private')).toBeDefined();
  await press('Open chat Old Expedition');
  expect(viewText()).toContain('DO NOT MERGE');
  expect(button('Submit channel text to radio').props.disabled).toBe(true);
  expect(carrierSwitch).not.toHaveBeenCalled();
});


test('managed messenger binds preference and send to verified configuration, not a slot callback', async () => {
  jest.spyOn(chatPreferenceStore, 'loadState').mockResolvedValue({
    entries: {[chatConfigs[1].id]: {...defaultChatPreferences, displayName: 'Private camp'}},
    sort: 'name',
  });
  await mount({enableChatManagement: true});
  expect(viewText()).toContain('Private camp');
  await room('Private');
  await draft('verified room message');
  await press('Submit channel text to radio');
  expect(verifiedSend).toHaveBeenCalledWith(chatConfigs[1], 'verified room message');
  expect(send).not.toHaveBeenCalled();
  expect(carrierSwitch).not.toHaveBeenCalled();
});

test('managed stale preflight preserves draft and does not claim a submission', async () => {
  jest.spyOn(chatPreferenceStore, 'loadState').mockResolvedValue({entries: {}, sort: 'name'});
  verifiedSend.mockRejectedValueOnce(new ChatOperationError('stale', 'No message was submitted. Refresh chats.'));
  await mount({enableChatManagement: true});
  await room('Private');
  await draft('keep this text');
  await press('Submit channel text to radio');
  expect(verifiedSend).toHaveBeenCalledTimes(1);
  expect(addLocal).not.toHaveBeenCalled();
  expect(viewText()).toContain('No message was submitted');
  const input = tree.root.findAll(node => node.props.accessibilityLabel === 'Carrier message draft' &&
    typeof node.props.onChangeText === 'function')[0];
  expect(input.props.value).toBe('keep this text');
});

test('managed inbox counts actual observed inbound, never a new history row alone', async () => {
  jest.spyOn(chatPreferenceStore, 'loadState').mockResolvedValue({entries: {}, sort: 'name'});
  await mount({enableChatManagement: true});
  messages = [{id: 'delayed-row', channelIndex: '1', channelName: 'Private',
    direction: 'received', status: 'confirmed', text: 'DELAYED UNOWNED', createdAt: new Date().toISOString()}];
  await rerender({enableChatManagement: true});
  expect(viewText()).not.toContain('DELAYED UNOWNED');
  const message: ParsedChannelMessage = {
    packetType: 'channel',
    channelIndex: '1',
    text: 'OBSERVED RADIO MESSAGE',
    timestamp: 100,
    textType: 0,
    snr: 0,
    pathLength: 0,
  };
  await act(async () => {meshCoreInboundInbox.publish(message);});
  messages = [...messages, {id: meshCoreInboundMessageId(message),
    channelIndex: '1', channelName: 'Private', direction: 'received', status: 'confirmed',
    text: message.text, createdAt: new Date().toISOString()}];
  await rerender({enableChatManagement: true});
  expect(viewText()).toContain('OBSERVED RADIO MESSAGE');
  expect(viewText()).toContain('1 unread messages');
  const ambiguous: ParsedChannelMessage = {...message, text: 'AMBIGUOUS QUEUE RECORD', timestamp: 101};
  await act(async () => {meshCoreInboundInbox.publish(ambiguous, {version: 1, source: 'native-session', origin: 'queued-generation-unknown', radio: null, configurationId: null, configurationName: null, timestamp: 101, snr: 0, pathLength: 0});});
  messages = [...messages, {id: meshCoreInboundMessageId(ambiguous), channelIndex: '1', channelName: 'Private', direction: 'received', status: 'confirmed', text: ambiguous.text, createdAt: new Date().toISOString()}];
  await rerender({enableChatManagement: true});
  expect(viewText()).not.toContain('AMBIGUOUS QUEUE RECORD');
  await room('Private');
  await press('Back to chats');
  expect(viewText()).not.toContain('1 unread messages');
});

test('managed inbox menu stays open across refresh and tab return retains the same draft', async () => {
  jest.spyOn(chatPreferenceStore, 'loadState').mockResolvedValue({entries: {}, sort: 'recent'});
  await mount({enableChatManagement: true});
  await press('Chat options Private');
  expect(button('Chat details')).toBeDefined();
  await rerender({enableChatManagement: true});
  expect(button('Chat details')).toBeDefined();
  await press('Close chat options');
  await press('Chat options Private');
  await press('Close chat options');
  await room('Private');
  await draft('Saved while navigating');
  await rerender({enableChatManagement: true, tabVisible: false, settingsVisible: true});
  await rerender({enableChatManagement: true, tabVisible: true, settingsVisible: false});
  const input = tree.root.findAll(node => node.props.accessibilityLabel === 'Carrier message draft' && typeof node.props.onChangeText === 'function')[0];
  expect(input.props.value).toBe('Saved while navigating');
  expect(listChats).toHaveBeenCalledTimes(1);
});

test('quick message fills composer without submitting', async () => {
  await mount();
  await room('Private');
  await press('Quick messages');
  await press('Ready to go.');
  const input = tree.root.findAll(node => node.props.accessibilityLabel === 'Carrier message draft' && typeof node.props.onChangeText === 'function')[0];
  expect(input.props.value).toBe('Ready to go.');
  expect(send).not.toHaveBeenCalled();
});

test('managed recent ordering uses attributed activity rather than channel name or ambiguous backlog', async () => {
  jest.spyOn(chatPreferenceStore, 'loadState').mockResolvedValue({entries: {}, sort: 'recent'});
  messages = [
    ...chatConfigs.map((chat, index): BushMeshChannelMessage => ({
      id: 'attributed-' + chat.id, channelIndex: String(chat.slot), channelName: chat.name,
      text: 'Local submission', direction: 'sent', status: 'accepted',
      createdAt: new Date(index === 0 ? 2000 : 1000).toISOString(),
      conversation: {version: 1, provenance: 'local-submission', radioId: chat.radio,
        channelGeneration: 'config:1:' + chat.id, channelIndex: String(chat.slot), channelName: chat.name},
    })),
    {id: 'unattributed-newer', channelIndex: '1', channelName: 'Private',
      text: 'Ambiguous backlog', direction: 'received', status: 'confirmed', createdAt: new Date(3000).toISOString()},
  ];
  await mount({enableChatManagement: true});
  expect(tree.root.findByType(RadioInbox).props.conversations).toMatchObject([
    {channel: {channelName: 'Public'}, activityMs: 2000},
    {channel: {channelName: 'Private'}, activityMs: 1000},
  ]);
});

test('conversation sheet dismisses by backdrop and Android Back and opens another identity', async () => {
  await mount();
  await press('Chat options Public');
  expect(tree.root.findByType(Modal).props.visible).toBe(true);
  await press('Dismiss conversation options');
  expect(tree.root.findAllByType(Modal)).toHaveLength(0);
  await press('Chat options Private');
  await act(async () => tree.root.findByType(Modal).props.onRequestClose());
  expect(tree.root.findAllByType(Modal)).toHaveLength(0);
  await press('Chat options Public');
  await press('Close chat options');
  await press('Chat options Private');
  expect(button('Pin chat')).toBeDefined();
});

test('connection strip opens existing setup navigation callback', async () => {
  connected = false;
  const open = jest.fn();
  await mount({onOpenRadioConnection: open});
  await press('Connect radio');
  expect(open).toHaveBeenCalledTimes(1);
  expect(send).not.toHaveBeenCalled();
});

test('global templates reload on settings return, not ordinary controller renders, and ignore stale reads', async () => {
  jest.spyOn(chatPreferenceStore, 'loadState').mockResolvedValue({entries: {}, sort: 'recent'});
  let resolveOld!: (values: string[]) => void;
  const oldRead = new Promise<string[]>(resolve => {resolveOld = resolve;});
  const load = jest.spyOn(chatPreferenceStore, 'loadGlobalQuickMessages')
    .mockReturnValueOnce(oldRead)
    .mockResolvedValue(['Updated global template']);
  await mount({enableChatManagement: true});
  expect(load).toHaveBeenCalledTimes(1);
  await room('Private');
  await draft('Draft retained');
  await rerender({enableChatManagement: true});
  expect(load).toHaveBeenCalledTimes(1);
  await rerender({enableChatManagement: true, settingsVisible: true});
  expect(load).toHaveBeenCalledTimes(1);
  await rerender({enableChatManagement: true, settingsVisible: false});
  expect(load).toHaveBeenCalledTimes(2);
  await act(async () => {resolveOld(['Stale template']);});
  await press('Quick messages');
  expect(button('Updated global template')).toBeDefined();
  expect(viewText()).not.toContain('Stale template');
  expect(load).toHaveBeenCalledTimes(2);
  const input = tree.root.findAll(node => node.props.accessibilityLabel === 'Carrier message draft' && typeof node.props.onChangeText === 'function')[0];
  expect(input.props.value).toBe('Draft retained');
  expect(verifiedSend).not.toHaveBeenCalled();
});

test('global template restoration pauses off-tab and leaves unmanaged messenger untouched', async () => {
  jest.spyOn(chatPreferenceStore, 'loadState').mockResolvedValue({entries: {}, sort: 'recent'});
  const load = jest.spyOn(chatPreferenceStore, 'loadGlobalQuickMessages').mockResolvedValue(['Global template']);
  await mount({enableChatManagement: true, tabVisible: false});
  expect(load).not.toHaveBeenCalled();
  await rerender({enableChatManagement: true, tabVisible: true});
  expect(load).toHaveBeenCalledTimes(1);
  await rerender({enableChatManagement: true, tabVisible: false});
  expect(load).toHaveBeenCalledTimes(1);
  await rerender({enableChatManagement: true, tabVisible: true});
  expect(load).toHaveBeenCalledTimes(2);
  await rerender({enableChatManagement: false, tabVisible: true});
  expect(load).toHaveBeenCalledTimes(2);
});


test('durable associated receive stays unread behind a hidden room until visible', async () => {
  jest.spyOn(chatPreferenceStore, 'loadState').mockResolvedValue({entries: {}, sort: 'recent'});
  await mount({enableChatManagement: true});
  await room('Private');
  await rerender({enableChatManagement: true, tabVisible: false});
  messages = [{id: 'offscreen-durable', channelIndex: '1', channelName: 'Private', direction: 'received', status: 'confirmed',
    text: 'OFFSCREEN DURABLE RECEIVE', createdAt: new Date().toISOString(),
    conversation: {version: 1, radioId: chatRadio, channelGeneration: 'config:1:' + chatConfigs[1].id, channelIndex: '1', channelName: 'Private', provenance: 'local-observation'}}];
  await rerender({enableChatManagement: true, tabVisible: false});
  expect(chatPreferenceStore.update).not.toHaveBeenCalledWith(chatConfigs[1].id, expect.objectContaining({readIds: ['offscreen-durable']}), 1);
  await rerender({enableChatManagement: true, tabVisible: true});
  expect(chatPreferenceStore.update).toHaveBeenCalledWith(chatConfigs[1].id, {readIds: ['offscreen-durable'], unread: false}, 1);
  expect(viewText()).toContain('OFFSCREEN DURABLE RECEIVE');
  expect(viewText()).toContain('First unread message');
  expect(verifiedSend).not.toHaveBeenCalled();
});


test('message reply and forwarding prepare drafts without transmitting', async () => {
  jest.spyOn(chatPreferenceStore, 'loadState').mockResolvedValue({entries: {}, sort: 'recent'});
  messages = [{id: 'forward-source', channelIndex: '1', channelName: 'Private', direction: 'received', status: 'confirmed', text: 'Camp is ready', createdAt: new Date().toISOString(), conversation: {version: 1, radioId: chatRadio, channelGeneration: 'config:1:' + chatConfigs[1].id, channelIndex: '1', channelName: 'Private', provenance: 'local-observation'}}];
  await mount({enableChatManagement: true});
  await room('Private');
  const actions = () => tree.root.findAll(node => node.props.accessibilityLabel === 'Message actions' && typeof node.props.onLongPress === 'function')[0];
  await act(async () => {actions().props.onLongPress();});
  await press('Reply to message');
  expect(viewText()).toContain('Replying to: Camp is ready');
  await press('Include reply quote');
  expect(tree.root.findAll(node => node.props.accessibilityLabel === 'Carrier message draft' && typeof node.props.onChangeText === 'function')[0].props.value).toBe('> Camp is ready\n');
  await act(async () => {actions().props.onLongPress();});
  await press('Forward message');
  await press('Forward to Public');
  expect(tree.root.findAll(node => node.props.accessibilityLabel === 'Carrier message draft' && typeof node.props.onChangeText === 'function')[0].props.value).toBe('Camp is ready');
  expect(verifiedSend).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});


function dictationFixture() {
  jest.spyOn(chatPreferenceStore,'loadState').mockResolvedValue({entries:{},sort:'recent'});
  jest.spyOn(nativeSpeechRecognition,'isSupported').mockReturnValue(true);
  jest.spyOn(nativeSpeechRecognition,'supportsHeldRecognition').mockReturnValue(true);
  jest.spyOn(nativeSpeechRecognition,'getStatus').mockResolvedValue({supported:true,listening:false,apiLevel:36,reason:null});
  jest.spyOn(nativeSpeech,'getStatus').mockResolvedValue({initialized:true,initializing:false,failed:false,languageTag:'en-AU',recognitionLocale:'en-GB',criticalAlertsEnabled:true,radioMessagesEnabled:false});
  jest.spyOn(PermissionsAndroid,'check').mockResolvedValue(true);
  let resolve!:(result:NativeSpeechRecognitionResult)=>void;
  const result=new Promise<NativeSpeechRecognitionResult>(done=>{resolve=done;});
  const recognize=jest.spyOn(nativeSpeechRecognition,'recognizeHeld').mockReturnValue(result);
  const finish=jest.spyOn(nativeSpeechRecognition,'finishHeld').mockResolvedValue(true);
  let phase: Parameters<typeof nativeSpeechRecognition.subscribeSessionState>[0] | undefined;
  let audio: Parameters<typeof nativeSpeechRecognition.subscribeAudioLevel>[0] | undefined;
  jest.spyOn(nativeSpeechRecognition,'subscribeSessionState').mockImplementation(listener=>{phase=listener;return ()=>{phase=undefined;};});
  jest.spyOn(nativeSpeechRecognition,'subscribeAudioLevel').mockImplementation(listener=>{audio=listener;return ()=>{audio=undefined;};});
  return {recognize,finish,resolve, ready:()=>phase?.({supported:true,listening:true,apiLevel:36,reason:null,phase:'listening',requestId:recognize.mock.calls[0][1]}),
    level:(rmsDb:number)=>audio?.({requestId:recognize.mock.calls[0][1],rmsDb})};
}
const finalHeld={text:'final dictated text',confidence:.95,durationMs:1000,alternatives:[]};
const draftValue=()=>tree.root.findAll(node=>node.props.accessibilityLabel==='Carrier message draft'&&typeof node.props.onChangeText==='function')[0].props.value;
test('early recognition result waits for tick and appends to draft without transmission',async()=>{
  const os=Platform.OS;Object.defineProperty(Platform,'OS',{configurable:true,value:'android'});
  const f=dictationFixture();
  try{
    await mount({enableChatManagement:true});await room('Private');await draft('Existing draft');
    await press('Dictate message');
    expect(f.recognize).toHaveBeenCalledTimes(1);
    expect(f.recognize.mock.calls[0][0]).toBe('en-GB');
    expect(tree.root.findAll(n=>n.props.accessibilityLabel==='Voice command')).toHaveLength(0);
    expect(tree.root.findAll(n=>n.props.accessibilityLabel==='Submit channel text to radio')).toHaveLength(0);
    await act(async()=>{f.resolve(finalHeld);});
    expect(viewText()).toContain('Speech ready');
    expect(chatPreferenceStore.update).not.toHaveBeenCalledWith(expect.anything(),{draft:'Existing draft final dictated text'},expect.anything());
    await press('Confirm dictation');
    expect(draftValue()).toBe('Existing draft final dictated text');
    expect(send).not.toHaveBeenCalled();expect(verifiedSend).not.toHaveBeenCalled();
  }finally{await act(async()=>{f.resolve(finalHeld);});Object.defineProperty(Platform,'OS',{configurable:true,value:os});}
});
test('dictation displays real scoped audio activity and tick finishes once before draft insertion',async()=>{
  const os=Platform.OS;Object.defineProperty(Platform,'OS',{configurable:true,value:'android'});
  const f=dictationFixture();
  try{
    await mount({enableChatManagement:true});await room('Private');await draft('Existing');
    await press('Dictate message');
    await act(async()=>{f.ready();f.level(9);});
    expect(viewText()).toContain('Listening');
    expect(viewText()).toContain('Live microphone activity');
    await press('Confirm dictation');
    expect(f.finish).toHaveBeenCalledWith(f.recognize.mock.calls[0][1],false);
    expect(button('Confirm dictation').props.disabled).toBe(true);
    expect(viewText()).toContain('Processing speech');
    await act(async()=>{f.resolve(finalHeld);});
    expect(draftValue()).toBe('Existing final dictated text');
    expect(send).not.toHaveBeenCalled();expect(verifiedSend).not.toHaveBeenCalled();
  }finally{await act(async()=>{f.resolve(finalHeld);});Object.defineProperty(Platform,'OS',{configurable:true,value:os});}
});
test('X cancellation preserves original multiline draft and discards late recognition',async()=>{
  const os=Platform.OS;Object.defineProperty(Platform,'OS',{configurable:true,value:'android'});
  const f=dictationFixture();
  try{
    await mount({enableChatManagement:true});await room('Private');await draft('Keep\nthis');
    await press('Dictate message');await press('Cancel dictation');
    expect(f.finish).toHaveBeenCalledWith(f.recognize.mock.calls[0][1],true);
    await act(async()=>{f.resolve(finalHeld);});
    expect(draftValue()).toBe('Keep\nthis');expect(verifiedSend).not.toHaveBeenCalled();
  }finally{await act(async()=>{f.resolve(finalHeld);});Object.defineProperty(Platform,'OS',{configurable:true,value:os});}
});
test('permission denial keeps draft and never starts recognition',async()=>{
  const os=Platform.OS;Object.defineProperty(Platform,'OS',{configurable:true,value:'android'});
  const f=dictationFixture();
  jest.spyOn(PermissionsAndroid,'check').mockResolvedValue(false);
  jest.spyOn(PermissionsAndroid,'request').mockResolvedValue(PermissionsAndroid.RESULTS.DENIED);
  try{
    await mount({enableChatManagement:true});await room('Private');await draft('Keep');
    await press('Dictate message');
    expect(viewText()).toContain('Microphone permission denied');
    expect(draftValue()).toBe('Keep');
    expect(f.recognize).not.toHaveBeenCalled();expect(verifiedSend).not.toHaveBeenCalled();
  }finally{Object.defineProperty(Platform,'OS',{configurable:true,value:os});}
});
test('dictation cancels on hidden tab and discards late final text',async()=>{
  const os=Platform.OS;Object.defineProperty(Platform,'OS',{configurable:true,value:'android'});
  const f=dictationFixture();
  try{
    await mount({enableChatManagement:true});await room('Private');await draft('Keep');
    await press('Dictate message');
    expect(f.recognize).toHaveBeenCalledTimes(1);
    await rerender({enableChatManagement:true,tabVisible:false});
    expect(f.finish).toHaveBeenCalledWith(f.recognize.mock.calls[0][1],true);
    await act(async()=>{f.resolve(finalHeld);});
    await rerender({enableChatManagement:true,tabVisible:true});
    expect(draftValue()).toBe('Keep');expect(verifiedSend).not.toHaveBeenCalled();
  }finally{await act(async()=>{f.resolve(finalHeld);});Object.defineProperty(Platform,'OS',{configurable:true,value:os});}
});
test('switching conversations cancels dictation and cannot append its late result in either chat',async()=>{
  const os=Platform.OS;Object.defineProperty(Platform,'OS',{configurable:true,value:'android'});
  const f=dictationFixture();
  try{
    await mount({enableChatManagement:true});await room('Private');await draft('Private draft');
    await press('Dictate message');
    expect(f.recognize).toHaveBeenCalledTimes(1);
    await press('Back to chats');await room('Public');
    expect(f.finish).toHaveBeenCalledWith(f.recognize.mock.calls[0][1],true);
    await draft('Public draft');await act(async()=>{f.resolve(finalHeld);});
    expect(draftValue()).toBe('Public draft');
    await press('Back to chats');await room('Private');
    expect(draftValue()).toBe('Private draft');expect(verifiedSend).not.toHaveBeenCalled();
  }finally{await act(async()=>{f.resolve(finalHeld);});Object.defineProperty(Platform,'OS',{configurable:true,value:os});}
});

test('multiline composer retains its draft across keyboard dismissal and room changes without sending', async () => {
  await mount();
  await room('Private');
  const input = tree.root.findAll(node => node.props.accessibilityLabel === 'Carrier message draft' &&
    typeof node.props.onChangeText === 'function')[0];
  expect(input.props.multiline).toBe(true);
  expect(input.props.submitBehavior).toBe('newline');
  await draft('first line\nsecond line');
  const dismiss = jest.spyOn(Keyboard, 'dismiss');
  await press('Back to chats');
  expect(dismiss).toHaveBeenCalled();
  await room('Public');
  await draft('separate room');
  await press('Back to chats');
  await room('Private');
  expect(tree.root.findAll(node => node.props.accessibilityLabel === 'Carrier message draft' &&
    typeof node.props.onChangeText === 'function')[0].props.value).toBe('first line\nsecond line');
  expect(send).not.toHaveBeenCalled();
});

test('Legacy Radio Back while IME is visible preserves exact scope and draft, then closed Back navigates', async () => {
  jest.spyOn(radioImeLayout, 'nativeOwnsRadioImeBack').mockReturnValue(false);
  const listeners: Array<() => boolean | null | undefined> = [];
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
    listeners.push(handler);
    return {remove: () => {
      const index = listeners.indexOf(handler);
      if (index >= 0) listeners.splice(index, 1);
    }};
  });
  const visible = jest.spyOn(Keyboard, 'isVisible').mockReturnValue(false);
  const dismiss = jest.spyOn(Keyboard, 'dismiss');
  const forwarded = jest.fn();
  await mount({onRoomKeyboardVisibilityChange: forwarded});
  await room('Private');
  await draft('first line\nsecond line');
  const original = tree.root.findByType(RadioChatRoom).props.scope;
  const pressBack = async () => {
    let handled = false;
    await act(async () => {handled = [...listeners].reverse().some(handler => handler() === true);});
    expect(handled).toBe(true);
  };
  // Native insets may report visibility before RN's Keyboard singleton.
  await act(async () => {tree.root.findByType(RadioChatRoom).props.onKeyboardVisibilityChange(true);});
  await pressBack();
  expect(dismiss).toHaveBeenCalled();
  expect(equalScope(tree.root.findByType(RadioChatRoom).props.scope, original)).toBe(true);
  expect(tree.root.findByType(RadioChatRoom).props.draft).toBe('first line\nsecond line');
  expect(forwarded).toHaveBeenCalledWith(true);
  // The Android Keyboard singleton is an independent fallback.
  await act(async () => {tree.root.findByType(RadioChatRoom).props.onKeyboardVisibilityChange(false);});
  visible.mockReturnValue(true);
  await pressBack();
  expect(tree.root.findByType(RadioChatRoom).props.draft).toBe('first line\nsecond line');
  visible.mockReturnValue(false);
  await pressBack();
  expect(tree.root.findAllByType(RadioChatRoom)).toHaveLength(0);
  await room('Private');
  expect(tree.root.findByType(RadioChatRoom).props.draft).toBe('first line\nsecond line');
  expect(send).not.toHaveBeenCalled();
});

test('Native-owned IME Back leaves React navigation authoritative despite delayed visible and focus observations', async () => {
  jest.spyOn(radioImeLayout, 'nativeOwnsRadioImeBack').mockReturnValue(true);
  const listeners: Array<() => boolean | null | undefined> = [];
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
    listeners.push(handler);
    return {remove: () => {const index = listeners.indexOf(handler); if (index >= 0) listeners.splice(index, 1);}};
  });
  jest.spyOn(Keyboard, 'isVisible').mockReturnValue(true);
  await mount();
  await room('Private');
  await draft('first line\nsecond line');
  const original = tree.root.findByType(RadioChatRoom).props.scope;
  const staleRoom = tree.root.findByType(RadioChatRoom).props;
  // Native consumed the keyboard Back, but the bridge still reports open.
  await act(async () => {staleRoom.onKeyboardVisibilityChange(true);});
  expect(equalScope(tree.root.findByType(RadioChatRoom).props.scope, original)).toBe(true);
  expect(tree.root.findByType(RadioChatRoom).props.draft).toBe('first line\nsecond line');
  await act(async () => {expect([...listeners].reverse().some(handler => handler() === true)).toBe(true);});
  expect(tree.root.findAllByType(RadioChatRoom)).toHaveLength(0);
  await room('Private');
  expect(equalScope(tree.root.findByType(RadioChatRoom).props.scope, original)).toBe(true);
  expect(tree.root.findByType(RadioChatRoom).props.draft).toBe('first line\nsecond line');
  expect(send).not.toHaveBeenCalled();
});

test('quick message selection fills a draft rather than transmitting it', async () => {
  await mount();
  await room('Private');
  await press('Quick messages');
  await press('Ready to go.');
  expect(tree.root.findAll(node => node.props.accessibilityLabel === 'Carrier message draft' &&
    typeof node.props.onChangeText === 'function')[0].props.value).toBe('Ready to go.');
  expect(send).not.toHaveBeenCalled();
});

/** Real room and readiness panel under the same retained navigation/provider
 * lifetime as AppShell. No mock of the dictation composer. */
function VoiceSetupFixture() {
  const [settings, setSettings] = React.useState(false);
  const open = () => {Keyboard.dismiss(); setSettings(true);};
  const close = () => {Keyboard.dismiss(); setSettings(false);};
  return <SpeechProvider><ViewedConversationProvider>
    <RadioMessagingNavigationContext.Provider value={{openMessagingSettings:open,openVoiceReadiness:open,closeMessagingSettings:close}}>
      <RadioScreen enableChatManagement settingsVisible={settings} tabVisible/>
      {settings && <><VoiceReadinessPanel/><TouchableOpacity accessibilityLabel="Return from voice test" onPress={close}><Text>Back</Text></TouchableOpacity></>}
    </RadioMessagingNavigationContext.Provider>
  </ViewedConversationProvider></SpeechProvider>;
}
test('voice setup leaves multiline draft intact and hidden composer cannot cancel local recognition test',async()=>{
  const os=Platform.OS;Object.defineProperty(Platform,'OS',{configurable:true,value:'android'});
  const f=dictationFixture();
  const dismiss=jest.spyOn(Keyboard,'dismiss');
  const cancel=jest.spyOn(nativeSpeechRecognition,'cancel').mockResolvedValue(true);
  jest.spyOn(nativeSpeech,'isSupported').mockReturnValue(true);
  jest.spyOn(nativeSpeech,'getVoicePreferences').mockResolvedValue({locale:'en-GB',rate:1,voice:null,voices:[]});
  jest.spyOn(nativeSpeechRecognition,'getLanguageInventory').mockResolvedValue({locale:'en-GB',status:'installed',reason:null,installed:['en-GB'],pending:[],downloadable:[]});
  f.recognize.mockRejectedValueOnce(new Error('Offline language unavailable. Check speech-to-text setup.'));
  let finishTest!:(result:NativeSpeechRecognitionResult)=>void;
  const testResult=new Promise<NativeSpeechRecognitionResult>(done=>{finishTest=done;});
  f.recognize.mockReturnValueOnce(testResult).mockResolvedValueOnce({...finalHeld,text:'tap text'});
  try{
    configure();
    await act(async()=>{tree=TestRenderer.create(<VoiceSetupFixture/>);});
    await room('Private');await draft('first line\nsecond line');
    await press('Dictate message');
    expect(viewText()).toContain('Offline language unavailable');
    await press('Speech-to-text setup');
    expect(dismiss).toHaveBeenCalled();
    expect(tree.root.findAllByType(VoiceReadinessPanel)).toHaveLength(1);
    expect(tree.root.findAll(n=>n.props.accessibilityLabel==='Dictate message'&&typeof n.props.onPress==='function')).toHaveLength(0);
    await press('Test offline recognition');
    expect(f.recognize).toHaveBeenCalledTimes(2);
    expect(f.recognize).toHaveBeenLastCalledWith('en-GB',expect.any(String));
    expect(cancel).not.toHaveBeenCalled();
    await act(async()=>{finishTest({...finalHeld,text:'local test only'});});
    await press('Confirm dictation');
    expect(tree.root.findAll(n=>n.props.accessibilityLabel==='Local recognition test transcript'&&typeof n.props.onChangeText==='function')[0].props.value).toBe('local test only');
    expect(viewText()).toContain('Nothing transmitted');
    await press('Return from voice test');
    expect(draftValue()).toBe('first line\nsecond line');
    expect(tree.root.findAllByType(VoiceReadinessPanel)).toHaveLength(0);
    expect(send).not.toHaveBeenCalled();expect(verifiedSend).not.toHaveBeenCalled();
    await press('Dictate message');
    expect(f.recognize).toHaveBeenLastCalledWith('en-GB',expect.any(String));
    await press('Confirm dictation');
    expect(draftValue()).toBe('first line\nsecond line tap text');
  }finally{await act(async()=>{finishTest(finalHeld);f.resolve(finalHeld);});Object.defineProperty(Platform,'OS',{configurable:true,value:os});}
});

test('offline catalogue distinguishes hydration from an empty catalogue and exposes exact saved rows after load',async()=>{
  connected=false;addr=null;
  let resolve!:(state:Awaited<ReturnType<typeof chatPreferenceStore.loadState>>)=>void;
  const pending=new Promise<Awaited<ReturnType<typeof chatPreferenceStore.loadState>>>(done=>{resolve=done;});
  jest.spyOn(chatPreferenceStore,'loadState').mockReturnValue(pending);
  await mount({enableChatManagement:true});
  expect(viewText()).toContain('Restoring saved chats');
  expect(viewText()).not.toContain('No chats available offline');
  const chat=chatConfigs[0];
  await act(async()=>{resolve({entries:{[chat.id]:{...defaultChatPreferences,configuration:chat,incarnation:1,retired:false}},sort:'recent'});});
  expect(button('Chat options Public')).toBeDefined();
  expect(viewText()).not.toContain('Restoring saved chats');
  expect(verifiedSend).not.toHaveBeenCalled();
});
test('offline catalogue read failure is distinguished from a genuinely empty catalogue',async()=>{
  connected=false;addr=null;
  jest.spyOn(chatPreferenceStore,'loadState').mockRejectedValue(new Error('protected read failed'));
  await mount({enableChatManagement:true});
  expect(viewText()).toContain('Saved chats unavailable');
  expect(viewText()).not.toContain('No chats available offline');
});

test('conversation options heading retains intrinsic height and actions alone can shrink', async () => {
  const longName = 'Smoke Bravo — remote Australian convoy recovery and campsite coordination';
  connected = false; addr = null;
  const chat = chatConfigs[1];
  jest.spyOn(chatPreferenceStore, 'loadState').mockResolvedValue({
    entries: {[chat.id]: {...defaultChatPreferences, displayName: longName, configuration: chat, incarnation: 1, retired: false}},
    sort: 'recent',
  });
  await mount({enableChatManagement: true});
  await press('Chat options Private');
  const modal = tree.root.findByType(Modal);
  const heading = modal.findAllByType(Text).find(node => node.props.testID === 'conversation-options-heading');
  const actions = modal.findAllByType(ScrollView).find(node => node.props.testID === 'conversation-options-actions');
  expect(heading?.props.children).toBe(longName);
  expect(heading?.props.accessibilityRole).toBe('header');
  expect(heading?.props.numberOfLines).toBeUndefined();
  expect(heading?.props.allowFontScaling).not.toBe(false);
  expect(StyleSheet.flatten(heading?.props.style)).toEqual(expect.objectContaining({flexGrow: 0, flexShrink: 0}));
  expect(StyleSheet.flatten(heading?.props.style).flex).toBeUndefined();
  expect(StyleSheet.flatten(actions?.props.style)).toEqual(expect.objectContaining({flexGrow: 0, flexShrink: 1, minHeight: 0}));
  await press('Close chat options');
  expect(tree.root.findAllByType(Modal)).toHaveLength(0);
});

test('explicit Convoy chat navigation opens exact durable scope, never a reused slot, and consumes the request once', async () => {
  const chat = chatConfigs[1];
  const current = {radioId: chatRadio, channelGeneration: 'config:2:' + chat.id, channelIndex: '1', channelName: 'Private'};
  const previous = {...current, channelGeneration: 'config:1:' + chat.id};
  const unknown = {...current, channelGeneration: 'config:99:' + chat.id};
  const record = (id: string, scope: typeof current): BushMeshChannelMessage => ({
    id, channelIndex: scope.channelIndex, channelName: scope.channelName, text: id,
    direction: 'received', status: 'confirmed', createdAt: new Date().toISOString(),
    conversation: {...scope, version: 1, provenance: 'local-observation'},
  });
  messages = [record('current-receipt', current), record('old-incarnation-receipt', previous)];
  jest.spyOn(chatPreferenceStore, 'loadState').mockResolvedValue({
    entries: {[chat.id]: {...defaultChatPreferences, configuration: chat, incarnation: 2, retired: false}}, sort: 'recent',
  });
  const handled = jest.fn();
  const base = {enableChatManagement: true, onConversationRequestHandled: handled};
  await mount({...base, requestedConversation: current});
  let chatRoom = tree.root.findByType(RadioChatRoom);
  // Live scopes are identity-only; durable scopes may also carry ownership metadata.
  expect(equalScope(chatRoom.props.scope, current)).toBe(true);
  expect(equalScope(chatRoom.props.scope, previous)).toBe(false);
  expect(chatRoom.props.messages.map((entry: ScopedMessage) => entry.message.id)).toEqual(['current-receipt']);
  expect(chatRoom.props.messages[0].provenance).toBe('local-observation');
  expect(chatRoom.props.messages[0].message.conversation).toEqual({...current, provenance: 'local-observation', version: 1});
  expect(handled).toHaveBeenCalledTimes(1);
  await rerender({...base, requestedConversation: current});
  expect(handled).toHaveBeenCalledTimes(1);
  await rerender(base);
  await rerender({...base, requestedConversation: previous});
  chatRoom = tree.root.findByType(RadioChatRoom);
  expect(equalScope(chatRoom.props.scope, previous)).toBe(true);
  expect(equalScope(chatRoom.props.scope, current)).toBe(false);
  expect(chatRoom.props.scope).toMatchObject({provenance: 'local-observation', version: 1});
  expect(chatRoom.props.messages.map((entry: ScopedMessage) => entry.message.id)).toEqual(['old-incarnation-receipt']);
  expect(chatRoom.props.messages[0].provenance).toBe('local-observation');
  expect(chatRoom.props.messages[0].message.conversation).toEqual({...previous, provenance: 'local-observation', version: 1});
  expect(chatRoom.props.canSubmit).toBe(false);
  await rerender(base);
  await rerender({...base, requestedConversation: unknown});
  expect(tree.root.findAllByType(RadioChatRoom)).toHaveLength(0);
  expect(handled).toHaveBeenCalledTimes(3);
  expect(carrierSwitch).not.toHaveBeenCalled();
  expect(verifiedSend).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});
