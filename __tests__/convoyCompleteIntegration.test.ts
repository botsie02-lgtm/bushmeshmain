import {DEFAULT_DEVICE_PREFERENCES, decodeDevicePreferences, encodeDevicePreferences} from '../src/device/devicePreferenceCodec';
import {OperationalMessageWindow} from '../src/convoy/operationalMessageWindow';
import {ConvoySpeechPolicy} from '../src/speech/convoySpeechPolicy';
import {encodeUnverifiedChannelPosition} from '../src/convoy/fieldLocation/channelFieldWire';
import {bindingScope} from '../src/convoy/convoyVoiceSubmission';
import type {BushMeshChannelMessage} from '../src/state/BushMeshContext';
import {DevicePreferencesStore} from '../src/device/devicePreferences';

const travel = {radioId: 'radio-a', configurationId: 'a'.repeat(64), incarnation: 2, channelIndex: '1', channelName: 'Travel'};
const mic = {radioId: 'radio-a', configurationId: 'b'.repeat(64), incarnation: 4, channelIndex: '2', channelName: 'Talk'};
const now = 1800000000000;

test('travel group, vehicle and microphone/overlay preferences coexist across persistence and deselection', async () => {
  let raw: string | null = null;
  const port = {loadDevicePreferences: async () => raw, saveDevicePreferences: async (value: string) => {raw = value; return true;}};
  const store = new DevicePreferencesStore(port);
  const convoy = {microphone: mic, mapId: 'high-country', orientation: 'heading-up' as const, messageOverlayDurationMs: 15000 as const};
  await store.update({convoy});
  await store.update({travelGroup: travel, localVehicle: {name: 'Driver', vehicle: '4WD', callsign: 'CarA', trackingColor: 'blue'}});
  const restored = new DevicePreferencesStore(port);
  await restored.initialize();
  expect(restored.getSnapshot()).toMatchObject({convoy, travelGroup: travel, localVehicle: {name: 'Driver', vehicle: '4WD', callsign: 'CarA', trackingColor: 'blue'}});
  await restored.update({travelGroup: null});
  expect(restored.getSnapshot().convoy).toEqual(convoy);
  expect(restored.getSnapshot().localVehicle?.trackingColor).toBe('blue');
  const untrusted = JSON.stringify({...DEFAULT_DEVICE_PREFERENCES, travelGroup: travel, localVehicle: {callsign: 'CarA', trackingColor: 'injected', consent: true}});
  expect(decodeDevicePreferences(untrusted).localVehicle).toEqual({name: '', vehicle: '', callsign: 'CarA'});
  expect(encodeDevicePreferences(restored.getSnapshot())).not.toContain('consent');
});

test('position frames stay in history but never enter ordinary overlays or speech; human messages survive', () => {
  const scope = bindingScope(mic);
  const message = (id: string, text: string): BushMeshChannelMessage => ({
    id, text, createdAt: new Date(now + 1).toISOString(), direction: 'received', status: 'accepted',
    channelIndex: scope.channelIndex, channelName: scope.channelName,
    conversation: {...scope, version: 1, provenance: 'local-observation'},
  });
  const field = message('position', 'CarA: ' + encodeUnverifiedChannelPosition({session: 'aa'.repeat(12),
    sequence: 1, issuedAtMs: now, latitude: -37, longitude: 146, claimedLabel: 'CarA',
    details: {color: 'blue', accuracyMeters: 8, speedKmh: 30, headingDegrees: 90}}));
  const human = message('human', 'Stop when safe.');
  const history = [field, human];
  const window = new OperationalMessageWindow();
  window.reset(scope, now);
  const policy = new ConvoySpeechPolicy();
  const owner = {};
  expect(policy.ticket(field)).toBeNull();
  policy.activate(owner); policy.update(owner, scope, false);
  expect(window.consume([field], now + 2, 8000, true)).toBeNull();
  expect(policy.admit(field, now + 2)).toBeNull();
  expect(window.consume(history, now + 2, 8000, true)?.id).toBe('human');
  const ticket = policy.admit(human, now + 2);
  expect(ticket).not.toBeNull();
  policy.setCapture(owner, true);
  expect(policy.permits(ticket!, human)).toBe(false);
  expect(history).toEqual([field, human]);
  policy.release(owner);
  expect(policy.ticket(field)).toBeNull();
});
