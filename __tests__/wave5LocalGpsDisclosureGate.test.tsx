import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {LocationSessionProvider, useLocationSession, LEGACY_AUTOMATIC_LOCATION_DISCLOSURE_ALLOWED} from '../src/state/LocationSessionContext';
import type {LocationFixHandler} from '../src/location/LocationProvider';
import {androidGpsLocationProvider} from '../src/location/AndroidGpsLocationProvider';
import {requestAndroidPreciseLocationPermission} from '../src/location/locationPermissions';
import {TripStore, tripStore} from '../src/convoy/navigation/tripStore';
import {ChannelFieldLocationSession, type ChannelFieldRadioPort} from '../src/convoy/fieldLocation/ChannelFieldLocationSession';
import {decodeUnverifiedChannelPosition} from '../src/convoy/fieldLocation/channelFieldWire';

const mockQueue = jest.fn();
const mockDrain = jest.fn(async () => undefined);
const mockSetLocal = jest.fn();
jest.mock('../src/state/BushMeshContext', () => ({useBushMesh: () => ({activeChannel: {channelIndex: '4'}})}));
jest.mock('../src/state/ConvoyContext', () => ({useConvoy: () => ({vehicles: [], setLocalPosition: mockSetLocal})}));
jest.mock('../src/state/RadioSessionContext', () => ({useRadioSession: () => ({
  snapshot: {transportReady: true, identityRef: '123456789ABC'}, queuePosition: mockQueue, drainOnce: mockDrain,
})}));
jest.mock('../src/persistence/AndroidTrackPersistence', () => ({androidTrackPersistence: {isSupported: () => false}}));
jest.mock('../src/location/AndroidGpsLocationProvider', () => ({androidGpsLocationProvider: {id: 'android-gps', label: 'Android GPS', isSupported: jest.fn(() => false), start: jest.fn()}}));
jest.mock('../src/location/locationPermissions', () => ({requestAndroidPreciseLocationPermission: jest.fn(async () => true)}));
jest.mock('../src/native/NativeFileExport', () => ({nativeFileExport: {isSupported: () => false}}));

test('even a ready raw link cannot auto-broadcast GPS or answer legacy requests; local recording remains', async () => {
  let value!: ReturnType<typeof useLocationSession>;
  let emit!: LocationFixHandler;
  const stop = jest.fn();
  function Observer() {value = useLocationSession(); return null;}
  let renderer!: TestRenderer.ReactTestRenderer;
  await act(async () => {renderer = TestRenderer.create(<LocationSessionProvider><Observer /></LocationSessionProvider>);});
  await act(async () => {
    value.startProvider({id: 'test', label: 'Android GPS', start: handler => {emit = handler; return stop;}});
  });
  const now = Date.now();
  await act(async () => {emit({latitude: -37.8, longitude: 144.9, timestampMs: now, accuracyMeters: 8});});
  expect(LEGACY_AUTOMATIC_LOCATION_DISCLOSURE_ALLOWED).toBe(false);
  expect(value.latestFix?.latitude).toBe(-37.8);
  expect(value.trackPoints).toHaveLength(1);
  expect(mockSetLocal).toHaveBeenCalled();
  expect(value.transmittedPlanCount).toBe(0);
  expect(value.respondToPositionRequest(4, now)).toMatchObject({queued: false, entryId: null});
  expect(mockQueue).not.toHaveBeenCalled();
  expect(mockDrain).not.toHaveBeenCalled();
  await act(async () => {renderer.unmount();});
  expect(stop).toHaveBeenCalled();
});

test('shared native GPS starts once, retains local fixes when a named trip stops, and ignores cancelled permission responses', async () => {
  let value!: ReturnType<typeof useLocationSession>;
  let emit!: LocationFixHandler;
  const stop = jest.fn();
  const provider = jest.mocked(androidGpsLocationProvider);
  provider.isSupported.mockReturnValue(true);
  provider.start.mockImplementation(handler => {emit = handler; return stop;});
  const permission = jest.mocked(requestAndroidPreciseLocationPermission);
  permission.mockResolvedValue(true);
  let raw: string | null = null;
  const store = new TripStore({loadConvoyTrips: async () => raw, saveConvoyTrips: async v => {raw = v; return true;}});
  await store.initialize();
  const ingest = jest.spyOn(tripStore, 'ingest').mockImplementation((fix, verified) => store.ingest(fix, verified));
  function Observer() {value = useLocationSession(); return null;}
  let renderer!: TestRenderer.ReactTestRenderer;
  try {
    await act(async () => {renderer = TestRenderer.create(<LocationSessionProvider><Observer /></LocationSessionProvider>);});
    expect(provider.start).not.toHaveBeenCalled();
    await act(async () => {await Promise.all([value.startNativeGps(), value.startNativeGps()]);});
    expect(provider.start).toHaveBeenCalledTimes(1);
    expect(value.nativeSource).toBe(true);
    const now = Date.now();
    await store.start('Shared GPS trip', now);
    await act(async () => {emit({latitude: -37, longitude: 146, timestampMs: now, accuracyMeters: 8, nativeVerified: true});});
    expect(store.getSnapshot().archive.trips[0].points).toHaveLength(1);
    await store.stop();
    await act(async () => {emit({latitude: -37.001, longitude: 146, timestampMs: now + 1, accuracyMeters: 8, nativeVerified: true});});
    expect(value.latestFix?.latitude).toBe(-37.001);
    expect(store.getSnapshot().archive.trips[0].points).toHaveLength(1);
    expect(stop).not.toHaveBeenCalled();
    await act(async () => {await value.startNativeGps();});
    expect(provider.start).toHaveBeenCalledTimes(1);
    await act(async () => {value.stop();});
    expect(stop).toHaveBeenCalledTimes(1);
    let resolve!: (allowed: boolean) => void;
    permission.mockImplementationOnce(() => new Promise(done => {resolve = done;}));
    let pending!: Promise<void>;
    await act(async () => {pending = value.startNativeGps();});
    await act(async () => {value.stop(); resolve(true); await pending;});
    expect(provider.start).toHaveBeenCalledTimes(1);
    expect(value.status).toBe('stopped');
  } finally {
    if (renderer) await act(async () => {renderer.unmount();});
    ingest.mockRestore();
    provider.isSupported.mockReturnValue(false);
    provider.start.mockReset();
    permission.mockReset();
  }
});

test('native GPS feeds the named trip and explicitly consented vehicle sharing concurrently, with independent stop controls', async () => {
  let value!: ReturnType<typeof useLocationSession>;
  let emit!: LocationFixHandler;
  const providerStop = jest.fn();
  const provider = jest.mocked(androidGpsLocationProvider);
  const permission = jest.mocked(requestAndroidPreciseLocationPermission);
  provider.isSupported.mockReturnValue(true);
  provider.start.mockImplementation(handler => {emit = handler; return providerStop;});
  permission.mockResolvedValue(true);
  let now = Date.now();
  let raw: string | null = null;
  const store = new TripStore({loadConvoyTrips: async () => raw, saveConvoyTrips: async v => {raw = v; return true;}});
  const ingest = jest.spyOn(tripStore, 'ingest').mockImplementation((fix, verified) => store.ingest(fix, verified, now));
  const sendChannelMessage = jest.fn(async (_channel: number, _text: string) => undefined);
  const port: ChannelFieldRadioPort = {
    isConnected: () => true, isPrivateChannel: index => index === 4,
    currentModem: () => ({spreadingFactor: 9, bandwidthKhz: 125, codingRate: 5}),
    sendChannelMessage, randomBytes: async () => new Uint8Array(12).fill(42),
    subscribeMessages: () => () => {}, subscribeConnection: () => () => {},
  };
  const sharing = new ChannelFieldLocationSession(port, () => ({
    providerId: value.nativeSource ? 'android-gps' : 'none',
    status: value.status, fix: value.latestFix,
  }), () => now, {color: 'blue', cadenceSeconds: 60});
  function Observer() {value = useLocationSession(); return null;}
  let renderer!: TestRenderer.ReactTestRenderer;
  try {
    await store.initialize();
    await act(async () => {renderer = TestRenderer.create(<LocationSessionProvider><Observer /></LocationSessionProvider>);});
    await act(async () => {await value.startNativeGps();});
    expect(provider.start).toHaveBeenCalledTimes(1);
    expect(await store.start('High Country', now)).toBe(true);
    await act(async () => {emit({latitude: -37, longitude: 146, timestampMs: now, accuracyMeters: 8, speedKmh: 30, nativeVerified: true});});
    expect(store.getSnapshot().archive.trips[0].points).toHaveLength(1);
    expect(await sharing.shareLatestFix()).toMatchObject({kind: 'suppressed', reason: 'disabled'});
    expect(sendChannelMessage).not.toHaveBeenCalled();
    expect(await sharing.start({channelIndex: 4, claimedLabel: 'CarA', privacyWarningAccepted: true})).toBe(true);
    expect(await sharing.shareLatestFix()).toMatchObject({kind: 'submitted-to-meshcore'});
    expect(decodeUnverifiedChannelPosition(sendChannelMessage.mock.calls[0][1])).toMatchObject({claimedLabel: 'CarA', latitude: -37});
    now += 60_001;
    await act(async () => {emit({latitude: -37.001, longitude: 146, timestampMs: now, accuracyMeters: 8, speedKmh: 30, nativeVerified: true});});
    expect(store.getSnapshot().archive.trips[0].points).toHaveLength(2);
    expect(await sharing.shareLatestFix()).toMatchObject({kind: 'submitted-to-meshcore'});
    expect(await store.stop()).toBe(true);
    expect(sharing.snapshot().sharingEnabled).toBe(true);
    now += 60_001;
    await act(async () => {emit({latitude: -37.002, longitude: 146, timestampMs: now, accuracyMeters: 8, speedKmh: 30, nativeVerified: true});});
    // The first two reports used the early interval. The next one must
    // wait for the rolling budget, independently of the trip recorder.
    expect(await sharing.shareLatestFix()).toMatchObject({kind: 'suppressed', reason: 'rolling-window-spacing'});
    expect(sendChannelMessage).toHaveBeenCalledTimes(2);
    expect(sharing.snapshot().sharingEnabled).toBe(true);
    now += 50_000;
    await act(async () => {emit({latitude: -37.0025, longitude: 146, timestampMs: now, accuracyMeters: 8, speedKmh: 30, nativeVerified: true});});
    expect(await sharing.shareLatestFix()).toMatchObject({kind: 'submitted-to-meshcore'});
    expect(decodeUnverifiedChannelPosition(sendChannelMessage.mock.calls[2][1])).toMatchObject({latitude: -37.0025});
    expect(store.getSnapshot().archive.trips[0].points).toHaveLength(2);
    expect(await store.start('Return', now)).toBe(true);
    sharing.stop();
    now += 60_001;
    await act(async () => {emit({latitude: -37.003, longitude: 146, timestampMs: now, accuracyMeters: 8, speedKmh: 30, nativeVerified: true});});
    expect(store.getSnapshot().archive.trips[1].points).toHaveLength(1);
    expect(await sharing.shareLatestFix()).toMatchObject({kind: 'suppressed', reason: 'disabled'});
    expect(sendChannelMessage).toHaveBeenCalledTimes(3);
    expect(providerStop).not.toHaveBeenCalled();
    expect(provider.start).toHaveBeenCalledTimes(1);
    expect(await store.stop()).toBe(true);
  } finally {
    sharing.dispose();
    if (renderer) await act(async () => {renderer.unmount();});
    ingest.mockRestore();
    provider.isSupported.mockReturnValue(false);
    provider.start.mockReset();
    permission.mockReset();
  }
});
