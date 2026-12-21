import {decodeTravelGroupBinding} from '../src/device/devicePreferenceCodec';
import {validateMeshCoreChannelIndex} from '../src/meshcore/meshcoreProvisioning';
import {ChatPreferenceStore} from '../src/radio/chatManagement/chatPreferences';
import {buildMessengerConversations, validChannelIndex} from '../src/screens/radioMessenger/messengerModel';

const radio = 'test-radio';
const configs = [4, 8, 39].map(slot => ({
  id: slot.toString(16).padStart(64, '0'), radio, slot,
  name: 'Trail ' + slot, privateChannel: true,
}));

test('higher slots survive a catalogue reload and remain selectable in chat and travel groups', async () => {
  let data: string | null = null;
  const storage = {
    loadChatPreferences: async () => data,
    saveChatPreferences: async (s: string) => {data = s; return true;},
    chatConfigurationId: async () => 'a'.repeat(64),
  };
  await new ChatPreferenceStore(() => storage).rememberConfigurations(radio, configs);
  const entries = await new ChatPreferenceStore(() => storage).load();
  const scopes = configs.map(c => {
    expect(entries[c.id].configuration).toEqual(c);
    const binding = {
      radioId: c.radio, configurationId: c.id, incarnation: 1,
      channelIndex: String(c.slot), channelName: c.name,
    };
    expect(decodeTravelGroupBinding(binding)).toEqual(binding);
    return {...binding, channelGeneration: 'config:1:' + c.id};
  });
  const channels = scopes.map(({channelIndex, channelName}) => ({
    channelIndex, channelName, secret: 'Configured (redacted)',
  }));
  const rows = buildMessengerConversations({channels, scopes, messages: []});
  expect(rows.map(row => Number(row.channel.channelIndex)).sort((a, b) => a - b)).toEqual([4, 8, 39]);
});

test('stored slots are canonical byte values and live writes respect device capacity', () => {
  for (const value of ['08', ' 8', '1.5', '-1', '256', '', 'NaN']) {
    expect(validChannelIndex(value)).toBe(false);
  }
  expect(validChannelIndex('0')).toBe(true);
  expect(validateMeshCoreChannelIndex(39, 40)).toBeUndefined();
  expect(() => validateMeshCoreChannelIndex(8, 8)).toThrow();
  expect(() => validateMeshCoreChannelIndex(256, 512)).toThrow();
  expect(() => validateMeshCoreChannelIndex(1, NaN)).toThrow();
});
