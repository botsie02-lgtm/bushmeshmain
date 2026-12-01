import {resolveTravelGroup, travelGroupBinding, verifyTravelGroup} from '../src/convoy/travelGroup';
import {defaultChatPreferences, type ChatConfiguration, type ChatPreferenceSnapshot} from '../src/radio/chatManagement/chatPreferences';
import {DEFAULT_DEVICE_PREFERENCES, decodeDevicePreferences, encodeDevicePreferences} from '../src/device/devicePreferenceCodec';
import {DevicePreferencesStore} from '../src/device/devicePreferences';

const chat: ChatConfiguration = {id: 'a'.repeat(64), radio: 'radio-a', slot: 2, name: 'High Country', privateChannel: true};
const prefs: ChatPreferenceSnapshot = {[chat.id]: {...defaultChatPreferences,
  configuration: chat, incarnation: 3, retired: false}};
const binding = travelGroupBinding(chat, prefs)!;

describe('private travel group binding', () => {
  it('requires exact private radio, configuration, slot, name and incarnation', () => {
    expect(binding).toEqual({radioId: chat.radio, configurationId: chat.id, incarnation: 3, channelIndex: '2', channelName: chat.name});
    expect(resolveTravelGroup(binding, chat.radio, [chat], prefs)).toEqual(chat);
    expect(resolveTravelGroup(binding, null, [chat], prefs)).toBeNull();
    expect(resolveTravelGroup(binding, 'radio-b', [chat], prefs)).toBeNull();
    for (const stale of [{...chat, slot: 3}, {...chat, name: 'Other'}, {...chat, privateChannel: false}, {...chat, id: 'b'.repeat(64)}]) {
      expect(resolveTravelGroup(binding, chat.radio, [stale], prefs)).toBeNull();
    }
    expect(resolveTravelGroup(binding, chat.radio, [chat], {[chat.id]: {...prefs[chat.id], incarnation: 4}})).toBeNull();
    expect(resolveTravelGroup(binding, chat.radio, [chat], {[chat.id]: {...prefs[chat.id], retired: true}})).toBeNull();
    expect(resolveTravelGroup(binding, chat.radio, [chat, chat], prefs)).toBeNull();
  });

  it('requires fresh readback and rejects changes across the native call', async () => {
    let epoch = 1;
    const port = {getChatRadio: () => chat.radio, getChatSessionEpoch: () => epoch,
      verifyChatConfiguration: jest.fn(async (_chat: ChatConfiguration) => {}),
      loadPreferences: jest.fn(async (): Promise<ChatPreferenceSnapshot> => prefs)};
    expect(await verifyTravelGroup(port, chat, binding)).toEqual(binding);
    port.verifyChatConfiguration.mockImplementationOnce(async () => {epoch += 1;});
    expect(await verifyTravelGroup(port, chat, binding)).toBeNull();
    port.loadPreferences.mockResolvedValueOnce(prefs).mockResolvedValueOnce({
      [chat.id]: {...prefs[chat.id], incarnation: 4},
    });
    expect(await verifyTravelGroup(port, chat, binding)).toBeNull();
    port.verifyChatConfiguration.mockRejectedValueOnce(new Error('unavailable'));
    expect(await verifyTravelGroup(port, chat, binding)).toBeNull();
  });

  it('persists selection and local vehicle separately from microphone without secrets', async () => {
    let raw: string | null = null;
    const native = {loadDevicePreferences: async () => raw,
      saveDevicePreferences: async (value: string) => {raw = value; return true;}};
    const store = new DevicePreferencesStore(native);
    await store.update({travelGroup: binding, localVehicle: {name: 'Driver', vehicle: '4WD', callsign: 'Car 1'}});
    const next = new DevicePreferencesStore(native);
    await next.initialize();
    expect(next.getSnapshot().travelGroup).toEqual(binding);
    expect(next.getSnapshot().localVehicle?.vehicle).toBe('4WD');
    expect(next.getSnapshot().convoy).toBeUndefined();
    await next.update({travelGroup: null});
    const restarted = new DevicePreferencesStore(native);
    await restarted.initialize();
    expect(restarted.getSnapshot().travelGroup).toBeNull();
    expect(restarted.getSnapshot().localVehicle?.vehicle).toBe('4WD');
    const encoded = encodeDevicePreferences({...DEFAULT_DEVICE_PREFERENCES,
      travelGroup: {...binding, secretHex: 'sensitive'} as typeof binding});
    expect(encoded).not.toContain('sensitive');
    expect(decodeDevicePreferences(JSON.stringify({...DEFAULT_DEVICE_PREFERENCES,
      travelGroup: {...binding, incarnation: 0}})).travelGroup).toBeNull();
  });
});
