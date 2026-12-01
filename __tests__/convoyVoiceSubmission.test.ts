
import {bindingFor, bindingMatches, bindingScope, resolveMicrophoneChat, submitConvoyVoice, unresolvedVoiceSubmission} from '../src/convoy/convoyVoiceSubmission';
import {defaultChatPreferences, type ChatConfiguration, type ChatPreferenceSnapshot} from '../src/radio/chatManagement/chatPreferences';
import {ChatOperationError} from '../src/radio/chatManagement/chatInvitations';
import {DEFAULT_DEVICE_PREFERENCES, DEFAULT_CONVOY_PREFERENCES, encodeDevicePreferences, decodeDevicePreferences} from '../src/device/devicePreferenceCodec';
import {DevicePreferencesStore} from '../src/device/devicePreferences';
import type {BushMeshDurableChannelMessageInput} from '../src/state/BushMeshContext';

const chat: ChatConfiguration = {id: 'a'.repeat(64), radio: 'verified-radio-a', slot: 2, name: 'Touring', privateChannel: true};
const second: ChatConfiguration = {...chat, id: 'b'.repeat(64), slot: 3, name: 'Camp'};
const preferences: ChatPreferenceSnapshot = {
  [chat.id]: {...defaultChatPreferences, configuration: chat, incarnation: 4, retired: false, draft: 'Keep this Radio draft'},
  [second.id]: {...defaultChatPreferences, configuration: second, incarnation: 1, retired: false},
};
const binding = bindingFor(chat, preferences)!;
const scope = bindingScope(binding);

function fixture() {
  let current = true;
  let saved = preferences;
  let cancelledBeforeRF = false;
  const transmit = jest.fn();
  const addDurableChannelMessage = jest.fn(async (_record: BushMeshDurableChannelMessageInput) => true);
  const finishDurableSubmission = jest.fn(async (_id: string, _outcome: unknown) => undefined);
  const sendVerifiedChat = jest.fn(async (expected: ChatConfiguration, text: string, before: () => Promise<void>, guard: () => boolean) => {
    await before();
    if (cancelledBeforeRF) current = false;
    if (!guard()) throw new ChatOperationError('stale', 'Changed.');
    transmit(expected, text);
  });
  const port = {sendVerifiedChat, loadPreferences: async () => saved, addDurableChannelMessage, finishDurableSubmission};
  return {port, transmit, setCurrent: (value: boolean) => {current = value;}, setSaved: (value: ChatPreferenceSnapshot) => {saved = value;},
    cancelBeforeRF: () => {cancelledBeforeRF = true;}, submit: (text = 'Ready to go.') => submitConvoyVoice(port, binding, chat, text, 'turn-one', () => current)};
}

test('exact radio, protected configuration and incarnation are all required; no slot/name fallback', () => {
  expect(resolveMicrophoneChat(binding, [second, chat], preferences)).toEqual(chat);
  expect(resolveMicrophoneChat(binding, [{...chat, radio: 'replacement'}], preferences)).toBeNull();
  expect(resolveMicrophoneChat(binding, [{...chat, id: second.id}], preferences)).toBeNull();
  expect(resolveMicrophoneChat(binding, [chat], {...preferences, [chat.id]: {...preferences[chat.id], retired: true}})).toBeNull();
  expect(resolveMicrophoneChat(binding, [chat], {...preferences, [chat.id]: {...preferences[chat.id], incarnation: 5}})).toBeNull();
  expect(bindingMatches(binding, bindingFor(second, preferences))).toBe(false);
  expect(resolveMicrophoneChat(binding, [], preferences)).toBeNull();
});

test('encrypted device preference adapter round trips selection and map controls without secrets', async () => {
  let stored: string | null = null;
  const port = {loadDevicePreferences: async () => stored, saveDevicePreferences: async (value: string) => {stored = value; return true;}};
  const store = new DevicePreferencesStore(port);
  await store.update({convoy: {...DEFAULT_CONVOY_PREFERENCES, microphone: binding, mapId: 'regional-map', orientation: 'heading-up'}});
  const reopened = new DevicePreferencesStore(port);
  await reopened.initialize();
  expect(reopened.getSnapshot().convoy).toEqual({microphone: binding, mapId: 'regional-map', orientation: 'heading-up'});
  const polluted = {...DEFAULT_DEVICE_PREFERENCES, convoy: {...DEFAULT_CONVOY_PREFERENCES, microphone: {...binding, psk: 'DO-NOT-STORE'}, secret: 'DO-NOT-STORE'}};
  expect(encodeDevicePreferences(polluted)).not.toContain('DO-NOT-STORE');
  expect(decodeDevicePreferences(JSON.stringify({...polluted, convoy: {microphone: {...binding, configurationId: 'wrong'}}})).convoy?.microphone).toBeNull();
});

test('final text uses the exact verified chat and durable scoped journal before RF; not peer delivery', async () => {
  const f = fixture();
  expect(await f.submit('  Ready to go.  ')).toMatch(/Radio accepted.*peer delivery not confirmed/);
  expect(f.transmit).toHaveBeenCalledTimes(1);
  expect(f.transmit).toHaveBeenCalledWith(chat, 'Ready to go.');
  expect(f.port.addDurableChannelMessage).toHaveBeenCalledWith(expect.objectContaining({id: 'turn-one', text: 'Ready to go.', status: 'pending', conversation: {...scope, version: 1, provenance: 'local-submission'}}));
  expect(f.port.finishDurableSubmission).toHaveBeenCalledWith('turn-one', {status: 'accepted'});
  expect(preferences[chat.id].draft).toBe('Keep this Radio draft');
});

test('empty or overlength UTF-8 results do not even call the owning send service', async () => {
  const f = fixture();
  await f.submit(' ');
  await f.submit('é'.repeat(67));
  expect(f.port.sendVerifiedChat).not.toHaveBeenCalled();
  expect(f.port.addDurableChannelMessage).not.toHaveBeenCalled();
});

test('retirement or changed incarnation before final submission prevents RF', async () => {
  const f = fixture();
  f.setSaved({...preferences, [chat.id]: {...preferences[chat.id], incarnation: 5}});
  expect(await f.submit()).toMatch(/Nothing sent/);
  expect(f.transmit).not.toHaveBeenCalled();
  expect(f.port.addDurableChannelMessage).not.toHaveBeenCalled();
});

test('cancel/navigation after journal and immediately before RF records not-attempted outcome', async () => {
  const f = fixture();
  f.cancelBeforeRF();
  expect(await f.submit()).toMatch(/Nothing sent/);
  expect(f.transmit).not.toHaveBeenCalled();
  expect(f.port.finishDurableSubmission).toHaveBeenCalledWith('turn-one', {status: 'failed', submissionNotAttempted: true});
});

test('failed journal cannot transmit; timeout is never automatically retried', async () => {
  const f = fixture();
  f.port.addDurableChannelMessage.mockResolvedValueOnce(false);
  expect(await f.submit()).toMatch(/Nothing sent/);
  expect(f.transmit).not.toHaveBeenCalled();
  const g = fixture();
  g.port.sendVerifiedChat.mockImplementationOnce(async (_chat, _text, before) => {await before(); throw new Error('timed out');});
  expect(await g.submit()).toMatch(/uncertain.*Do not resend/);
  expect(g.port.sendVerifiedChat).toHaveBeenCalledTimes(1);
  expect(g.port.finishDurableSubmission).toHaveBeenCalledWith('turn-one', {status: 'failed', submissionFailure: {reason: 'timeout'}});
});

test('unresolved history blocks only the bound chat and distinguishes known not-attempted outcomes', () => {
  const record = {id: 'a', createdAt: '2026-12-01T00:00:00Z', channelIndex: '2', channelName: 'Touring', text: 'Test', direction: 'sent' as const, status: 'pending' as const, conversation: {...scope, version: 1 as const, provenance: 'local-submission' as const}};
  expect(unresolvedVoiceSubmission([record], scope)).toBe(true);
  expect(unresolvedVoiceSubmission([record], bindingScope(bindingFor(second, preferences)!))).toBe(false);
  expect(unresolvedVoiceSubmission([{...record, status: 'failed', submissionNotAttempted: true}], scope)).toBe(false);
  expect(unresolvedVoiceSubmission([{...record, status: 'accepted'}], scope)).toBe(false);
});

test('overlay duration is protected, whitelisted and survives a fresh preferences store', async () => {
  let stored: string | null = null;
  const port = {loadDevicePreferences: async () => stored,
    saveDevicePreferences: async (value: string) => {stored = value; return true;}};
  const store = new DevicePreferencesStore(port);
  for (const messageOverlayDurationMs of [4000, 8000, 15000] as const) {
    await store.update({convoy: {...DEFAULT_CONVOY_PREFERENCES, microphone: binding, messageOverlayDurationMs}});
    const reopened = new DevicePreferencesStore(port);
    await reopened.initialize();
    expect(reopened.getSnapshot().convoy).toMatchObject({microphone: binding, messageOverlayDurationMs});
  }
  for (const invalid of [0, -1, 60000, '8000', null]) {
    expect(decodeDevicePreferences(JSON.stringify({...DEFAULT_DEVICE_PREFERENCES,
      convoy: {...DEFAULT_CONVOY_PREFERENCES, messageOverlayDurationMs: invalid}})).convoy?.messageOverlayDurationMs).toBeUndefined();
  }
});
