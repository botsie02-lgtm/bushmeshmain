import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {Linking, Switch} from 'react-native';
import {DeviceGpsSettingsPanel} from '../src/components/DeviceGpsSettingsPanel';
import {readAndroidGpsReadiness} from '../src/device/gps/gpsReadiness';
import {gpsPreferences} from '../src/device/gps/gpsPreferences';

const start = jest.fn(async () => undefined);
const stop = jest.fn();
const mockSession = {status: 'stopped', nativeSource: false, providerLabel: null, latestFix: null, trackPoints: [], nativeGpsSupported: true, startNativeGps: start, stop, lastError: null};
jest.mock('../src/state/LocationSessionContext', () => ({useLocationSession: () => mockSession}));
jest.mock('../src/device/gps/gpsReadiness', () => ({readAndroidGpsReadiness: jest.fn()}));
jest.mock('../src/components/GpsFieldDiagnosticsPanel', () => ({GpsFieldDiagnosticsPanel: () => null}));

const readiness = {supported: true, precisePermission: 'granted' as const, approximatePermission: 'granted' as const, gpsEnabled: true, nativeTracking: false, provider: 'gps', visibility: 'active' as const, backgroundStartPermission: 'not-declared' as const, checkedAtMs: Date.now(), error: null};
let tree: TestRenderer.ReactTestRenderer;
beforeEach(() => {
  mockSession.status = 'stopped'; mockSession.nativeSource = false;
  start.mockClear(); stop.mockClear();
  jest.spyOn(gpsPreferences, 'initialize').mockResolvedValue(undefined);
  jest.mocked(readAndroidGpsReadiness).mockResolvedValue(readiness);
});
afterEach(async () => {if (tree) await act(async () => {tree.unmount();}); jest.restoreAllMocks();});
const control = () => tree.root.findByType(Switch);
test('GPS settings mount is passive; switch delegates explicit start and stop to canonical provider', async () => {
  await act(async () => {tree = TestRenderer.create(<DeviceGpsSettingsPanel/>);});
  expect(start).not.toHaveBeenCalled(); expect(stop).not.toHaveBeenCalled();
  expect(control().props.value).toBe(false);
  await act(async () => {control().props.onValueChange(true);});
  expect(start).toHaveBeenCalledTimes(1);
  mockSession.status = 'tracking-no-link'; mockSession.nativeSource = true;
  await act(async () => {tree.update(<DeviceGpsSettingsPanel/>);});
  expect(control().props.value).toBe(true);
  await act(async () => {control().props.onValueChange(false);});
  expect(stop).toHaveBeenCalledTimes(1);
});
test('system GPS disabled opens actual Android location settings without starting provider', async () => {
  jest.mocked(readAndroidGpsReadiness).mockResolvedValue({...readiness, gpsEnabled: false});
  const open = jest.spyOn(Linking, 'sendIntent').mockResolvedValue(undefined);
  await act(async () => {tree = TestRenderer.create(<DeviceGpsSettingsPanel/>);});
  await act(async () => {control().props.onValueChange(true);});
  expect(open).toHaveBeenCalledWith('android.settings.LOCATION_SOURCE_SETTINGS');
  expect(start).not.toHaveBeenCalled();
  expect(control().props.value).toBe(false);
});
