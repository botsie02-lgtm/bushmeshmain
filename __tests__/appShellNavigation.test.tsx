import React from 'react';
import ReactTestRenderer from 'react-test-renderer';

import {AppShell, MAIN_TABS} from '../src/app/shell/AppShell';
import {ConnectedFieldPulse} from '../src/app/fieldExperience/ConnectedFieldPulse';
import {BackHandler, Keyboard, StyleSheet} from 'react-native';
import {ConnectedDriveDashboard} from '../src/drive/dashboard/ConnectedDriveDashboard';
import {ConnectedFieldReadinessDashboard} from '../src/drive/fieldReadiness/ConnectedFieldReadinessDashboard';
import {MapScreen} from '../src/screens/MapScreen';
import {RadioScreen} from '../src/screens/RadioScreen';
import {RadioMessagingSettingsScreen} from '../src/screens/RadioMessagingSettingsScreen';
import {CarMessagingStatusBanner} from '../src/components/CarMessagingStatusBanner';
import {RadioSpeechStatusBanner} from '../src/components/RadioSpeechStatusBanner';
import {SpeechPttPanel} from '../src/components/SpeechPttPanel';
import {VoiceReadinessPanel} from '../src/speech/VoiceReadinessPanel';
import {nativeOutboundDiagnostics} from '../src/meshcore/nativeOutboundDiagnostics';

jest.mock('../src/state/SpeechContext', () => ({
  useSpeech: () => ({supported: true, runtimeState: 'ready', languageTag: 'en-AU'}),
}));
jest.mock('../src/state/CarMessagingContext', () => ({
  useCarMessaging: () => ({supported: true}),
}));

jest.mock('../src/state/LocationSessionContext', () => ({
  useLocationSession: () => ({status: 'stopped', latestFix: null}),
}));
jest.mock('../src/state/OfflineMapContext', () => ({
  useOfflineMaps: () => ({coverage: {complete: false}}),
}));
jest.mock('../src/state/BushMeshContext', () => ({
  useBushMesh: () => ({
    connectionStatus: 'Connected',
    messagePersistenceStatus: 'ready',
    activeChannel: {channelIndex: '0', channelName: 'Public carrier'},
    contacts: [{name: 'UNTRUSTED PUBLIC DEVICE'}],
  }),
}));
jest.mock('../src/app/activeContext/ViewedConversationContext', () => ({
  useViewedConversation: () => ({viewedConversation: null, setViewedConversation: jest.fn()}),
}));
jest.mock('../src/app/activeContext/ActiveOperationalConvoyContext', () => ({
  useActiveOperationalConvoy: () => ({
    activeConvoy: null,
    selectableConvoys: [],
    localIdentityRef: null,
    status: 'ready',
    notice: null,
    selectionDurable: false,
    selectConvoy: jest.fn(),
    clearActiveConvoy: jest.fn(),
    refresh: jest.fn(),
  }),
}));

jest.mock('../src/screens/DriveScreen', () => ({DriveScreen: () => null}));
jest.mock('../src/drive/dashboard/ConnectedDriveDashboard', () => ({ConnectedDriveDashboard: () => null}));
jest.mock('../src/drive/fieldReadiness/ConnectedFieldReadinessDashboard', () => ({ConnectedFieldReadinessDashboard: () => null}));
jest.mock('../src/screens/MapScreen', () => ({MapScreen: () => null}));
jest.mock('../src/components/MapPackCatalogPanel', () => ({MapPackCatalogPanel: () => null}));
jest.mock('../src/app/fieldExperience/ConnectedFieldPulse', () => ({
  ConnectedFieldPulse: () => null,
}));
jest.mock('../src/screens/ConvoyScreen', () => ({ConvoyScreen: () => null}));
jest.mock('../src/screens/RadioScreen', () => {
  const ReactModule = jest.requireActual<typeof React>('react');
  const {TouchableOpacity} = jest.requireActual<typeof import('react-native')>('react-native');
  const {RadioMessagingNavigationContext: Navigation} = jest.requireActual<typeof import('../src/app/shell/RadioMessagingNavigation')>('../src/app/shell/RadioMessagingNavigation');
  return {RadioScreen: () => {
    const navigation = ReactModule.useContext(Navigation);
    return ReactModule.createElement(TouchableOpacity, {accessibilityLabel:'Open direct voice setup fixture',onPress:navigation?.openVoiceReadiness});
  }};
});
jest.mock('../src/screens/NativeRadioSetupScreen', () => ({NativeRadioSetupScreen: () => null}));
jest.mock('../src/screens/ContactsScreen', () => ({ContactsScreen: () => null}));
jest.mock('../src/screens/LocationScreen', () => ({LocationScreen: () => null}));
jest.mock('../src/components/DeviceGpsSettingsPanel', () => ({DeviceGpsSettingsPanel: () => null}));
jest.mock('../src/screens/DeviceHubScreen', () => ({DeviceHubScreen: () => null}));

jest.mock('../src/components/CarMessagingStatusBanner', () => ({CarMessagingStatusBanner: () => null}));
jest.mock('../src/components/ConvoyFormationBanner', () => ({ConvoyFormationBanner: () => null}));
jest.mock('../src/components/ConvoyFormationGapBanner', () => ({ConvoyFormationGapBanner: () => null}));
jest.mock('../src/components/ConvoyLinkWatchBanner', () => ({ConvoyLinkWatchBanner: () => null}));
jest.mock('../src/components/ConvoyLossBanner', () => ({ConvoyLossBanner: () => null}));
jest.mock('../src/components/ConvoyReacquiredBanner', () => ({ConvoyReacquiredBanner: () => null}));
jest.mock('../src/components/ConvoyRecoveryBanner', () => ({ConvoyRecoveryBanner: () => null}));
jest.mock('../src/components/ConvoyRecoveryHistoryStrip', () => ({ConvoyRecoveryHistoryStrip: () => null}));
jest.mock('../src/components/DriveNavigationBanner', () => ({DriveNavigationBanner: () => null}));
jest.mock('../src/components/FieldNavigationPrompt', () => ({FieldNavigationPrompt: () => null}));
jest.mock('../src/components/FormationProposalBanner', () => ({FormationProposalBanner: () => null}));
jest.mock('../src/components/MapTrackExportBanner', () => ({MapTrackExportBanner: () => null}));
jest.mock('../src/components/RadioSpeechStatusBanner', () => ({RadioSpeechStatusBanner: () => null}));
jest.mock('../src/components/RecoveryCheckpointBanner', () => ({RecoveryCheckpointBanner: () => null}));
jest.mock('../src/components/RecoveryEscalationNotice', () => ({RecoveryEscalationNotice: () => null}));
jest.mock('../src/components/RecoveryReferenceNotice', () => ({RecoveryReferenceNotice: () => null}));
jest.mock('../src/components/RouteGuidanceBanner', () => ({RouteGuidanceBanner: () => null}));
jest.mock('../src/components/SecureDataStatusBanner', () => ({SecureDataStatusBanner: () => null}));
jest.mock('../src/components/SpeechPttPanel', () => ({SpeechPttPanel: () => null}));
jest.mock('../src/speech/VoiceReadinessPanel', () => ({VoiceReadinessPanel: () => null}));
jest.mock('../src/components/SpeechStatusBanner', () => ({SpeechStatusBanner: () => null}));

function visibleText(renderer: ReactTestRenderer.ReactTestRenderer): string {
  // React Native test-renderer host node; not a DOM JSX intrinsic type.
  const textNodes = renderer.root.findAllByType('Text' as unknown as React.ElementType);
  return textNodes.map(node => node.props.children).flat(Infinity).join(' ');
}

function renderedTabs(renderer: ReactTestRenderer.ReactTestRenderer) {
  // RN TouchableOpacity forwards accessibility props to multiple nested test
  // nodes, so one label/role represents one tab, not one renderer node.
  return MAIN_TABS.map(tab => {
    const match = renderer.root.findAllByProps({accessibilityLabel: tab.label})
      .find(node => node.props.accessibilityRole === 'tab' &&
        node.props.accessibilityState !== undefined);
    if (!match) throw new Error(`Missing main tab ${tab.label}`);
    return match;
  });
}

function pressByLabel(renderer: ReactTestRenderer.ReactTestRenderer, label: string): void {
  const match = renderer.root.findAllByProps({accessibilityLabel: label})
    .find(node => typeof node.props.onPress === 'function');
  if (!match) throw new Error(`Missing interactive action ${label}`);
  match.props.onPress();
}

test('five tabs start on the full-screen Convoy map without unverified member positions', async () => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(() => {
    renderer = ReactTestRenderer.create(<AppShell />);
  });

  const tabs = renderedTabs(renderer);
  expect(MAIN_TABS.map(tab => tab.key)).toEqual([
    'drive', 'radio', 'convoy', 'contacts', 'device',
  ]);
  expect(tabs).toHaveLength(5);
  expect(tabs.map(tab => tab.props.accessibilityState.selected)).toEqual([false, false, true, false, false]);
  expect(StyleSheet.flatten(tabs[2].props.style).minHeight).toBeGreaterThanOrEqual(56);
  const startupMap = renderer.root.findByType(MapScreen);
  expect(startupMap.props.activeConvoyId).toBeNull();
  expect(startupMap.props.authorisedMembers).toEqual([]);
  expect(startupMap.props.operationalControls).toBeDefined();
  expect(renderer.root.findAllByType(RadioScreen)).toHaveLength(0);
  expect(renderer.root.findAllByType(ConnectedFieldReadinessDashboard)).toHaveLength(0);
  expect(visibleText(renderer)).not.toContain('OFF-GRID VEHICLE NETWORK');
  expect(visibleText(renderer)).not.toContain('Travel together. Stay informed.');
  expect(visibleText(renderer)).not.toContain('UNTRUSTED PUBLIC DEVICE');

  await ReactTestRenderer.act(() => {pressByLabel(renderer, 'Drive');});
  expect(renderedTabs(renderer)[0].props.accessibilityState.selected).toBe(true);
  expect(visibleText(renderer)).toContain('No verified convoy');
  const field = renderer.root.findByType(ConnectedFieldReadinessDashboard);
  expect(field.props.roster).toBeNull();
  expect(field.props.verifiedAlerts).toBeNull();
  expect(field.props.carrierBinding).toBeNull();
  expect(field.props.imageryEvidence).toBeUndefined();
  expect(typeof field.props.onManageMapPacks).toBe('function');
  expect(typeof field.props.onOpenGpsSettings).toBe('function');
  expect(visibleText(renderer)).not.toContain('UNTRUSTED PUBLIC DEVICE');

  await ReactTestRenderer.act(() => {
    field.props.onOpenMap();
  });
  expect(visibleText(renderer)).toMatch(/Map\s*:\s*unverified legacy telemetry/);
  const map = renderer.root.findByType(MapScreen);
  expect(map.props.activeConvoyId).toBeNull();
  expect(map.props.authorisedMembers).toEqual([]);
  expect(typeof map.props.onManageMapPacks).toBe('function');
  expect(renderedTabs(renderer)).toHaveLength(5);

  await ReactTestRenderer.act(() => {
    pressByLabel(renderer, 'Back to Drive');
  });
  await ReactTestRenderer.act(() => {
    renderer.root.findByType(ConnectedFieldReadinessDashboard).props.onManageMapPacks();
  });
  expect(renderedTabs(renderer)[4].props.accessibilityState.selected).toBe(true);
  expect(visibleText(renderer)).toContain('Offline map packs');

  await ReactTestRenderer.act(() => {
    pressByLabel(renderer, 'Drive');
  });
  await ReactTestRenderer.act(() => {
    renderer.root.findByType(ConnectedFieldReadinessDashboard).props.onOpenGpsSettings();
  });
  expect(renderedTabs(renderer)[4].props.accessibilityState.selected).toBe(true);
  expect(visibleText(renderer)).toContain('GPS settings');
  expect(visibleText(renderer)).toContain('GPS controls');

  await ReactTestRenderer.act(() => {
    pressByLabel(renderer, 'Drive');
  });
  await ReactTestRenderer.act(() => {
    pressByLabel(renderer, 'Detailed Drive dashboard');
  });
  const dashboard = renderer.root.findByType(ConnectedDriveDashboard);
  expect(dashboard.props.roster).toBeNull();
  expect(dashboard.props.verifiedAlerts).toBeNull();
  expect(dashboard.props.carrierBinding).toBeNull();
  expect(typeof dashboard.props.onOpenMap).toBe('function');
  await ReactTestRenderer.act(() => {
    pressByLabel(renderer, 'Back to Drive');
  });
  expect(renderer.root.findAllByType(ConnectedFieldReadinessDashboard)).toHaveLength(1);
  expect(renderer.root.findAllByType(ConnectedDriveDashboard)).toHaveLength(0);

  await ReactTestRenderer.act(() => {
    pressByLabel(renderer, 'Device');
  });
  // Returning from Drive preserves the last Device subsection; it does not
  // remount providers or silently replace manually selected GPS preferences.
  expect(visibleText(renderer)).toContain('GPS settings');
  await ReactTestRenderer.act(() => {
    pressByLabel(renderer, 'Back to Device');
  });
  expect(visibleText(renderer)).toContain('GPS and location');

  await ReactTestRenderer.act(() => {
    pressByLabel(renderer, 'GPS and location');
  });
  expect(visibleText(renderer)).toContain('GPS settings');
  await ReactTestRenderer.act(() => {
    pressByLabel(renderer, 'GPS preferences');
  });
  expect(visibleText(renderer)).toContain('GPS controls');
  await ReactTestRenderer.act(() => {
    pressByLabel(renderer, 'GPS controls');
  });
  expect(visibleText(renderer)).toContain('GPS preferences');

  await ReactTestRenderer.act(() => {
    pressByLabel(renderer, 'Back to Device');
  });
  await ReactTestRenderer.act(() => {
    pressByLabel(renderer, 'Offline map packs');
  });
  expect(visibleText(renderer)).toContain('Offline map packs');
  expect(renderedTabs(renderer)[4].props.accessibilityState.selected).toBe(true);

  await ReactTestRenderer.act(() => {
    pressByLabel(renderer, 'Radio');
  });
  const radio = renderer.root.findByType(RadioScreen);
  expect(typeof radio.props.onOpenCarrierDetails).toBe('function');
  await ReactTestRenderer.act(() => {
    radio.props.onOpenCarrierDetails();
  });
  expect(visibleText(renderer)).toContain('Back to convoy selection');

  await ReactTestRenderer.act(() => {renderer.unmount();});
});


test('Wave 4 secure enrolment host is visible but denies all live membership actions', async () => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(<AppShell />);
  });
  await ReactTestRenderer.act(async () => { pressByLabel(renderer, 'Convoy'); });
  const map = renderer.root.findByType(MapScreen);
  expect(map.props.operationalControls).toBeDefined();
  expect(map.props.authorisedMembers).toEqual([]);
  expect(visibleText(renderer)).not.toContain('OFF-GRID VEHICLE NETWORK');
  expect(renderedTabs(renderer)).toHaveLength(5);
  await ReactTestRenderer.act(async () => {map.props.operationalControls.onOpenConvoy();});
  expect(visibleText(renderer)).toContain('Authenticated joining is disabled');
  await ReactTestRenderer.act(async () => {
    pressByLabel(renderer, 'View unavailable secure enrolment');
  });
  expect(renderedTabs(renderer)).toHaveLength(5);
  expect(visibleText(renderer)).toContain('Security');
  // No injected provider/transport/identity in this host, regardless of carrier connection.
  const disabled = renderer.root.findAll(node => node.props.accessibilityState?.disabled === true);
  expect(disabled.length).toBeGreaterThan(0);
  const dangerous = /^(Create Security v1 group|Prepare invitation|Submit authenticated join request|Approve request)/;
  expect(renderer.root.findAll(node =>
    node.props.accessibilityRole === 'button' &&
    typeof node.props.accessibilityLabel === 'string' &&
    dangerous.test(node.props.accessibilityLabel) &&
    node.props.accessibilityState?.disabled !== true,
  )).toHaveLength(0);
  await ReactTestRenderer.act(async () => {
    pressByLabel(renderer, 'Back to convoy selection');
  });
  expect(visibleText(renderer)).toContain('MeshCore carrier and legacy tools');
  await ReactTestRenderer.act(async () => {renderer.unmount();});
});


test('field pulse routes to existing five-tab destinations without ownership changes', async () => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(async () => {
    renderer = ReactTestRenderer.create(<AppShell />);
  });
  await ReactTestRenderer.act(async () => {pressByLabel(renderer, 'Drive');});
  const pulse = renderer.root.findByType(ConnectedFieldPulse);
  expect(pulse.props.compact).toBe(true);
  await ReactTestRenderer.act(async () => {pulse.props.onOpen('maps');});
  expect(renderedTabs(renderer)[4].props.accessibilityState.selected).toBe(true);
  expect(visibleText(renderer)).toContain('Offline map packs');
  expect(renderer.root.findAllByType(MapScreen)).toHaveLength(0);

  await ReactTestRenderer.act(async () => {pressByLabel(renderer, 'Drive');});
  await ReactTestRenderer.act(async () => {
    renderer.root.findByType(ConnectedFieldPulse).props.onOpen('gps');
  });
  expect(renderedTabs(renderer)[4].props.accessibilityState.selected).toBe(true);
  expect(visibleText(renderer)).toContain('GPS settings');

  await ReactTestRenderer.act(async () => {pressByLabel(renderer, 'Drive');});
  await ReactTestRenderer.act(async () => {
    renderer.root.findByType(ConnectedFieldPulse).props.onOpen('radio');
  });
  expect(renderedTabs(renderer)[1].props.accessibilityState.selected).toBe(true);

  await ReactTestRenderer.act(async () => {pressByLabel(renderer, 'Drive');});
  await ReactTestRenderer.act(async () => {
    renderer.root.findByType(ConnectedFieldPulse).props.onOpen('convoy');
  });
  expect(renderedTabs(renderer)[2].props.accessibilityState.selected).toBe(true);
  expect(renderer.root.findByType(MapScreen).props.operationalControls).toBeDefined();
  expect(visibleText(renderer)).not.toContain('Travel together. Stay informed.');
  expect(visibleText(renderer)).not.toContain('OFF-GRID VEHICLE NETWORK');
  expect(renderedTabs(renderer)).toHaveLength(5);
  await ReactTestRenderer.act(async () => {renderer.unmount();});
});


test('radio settings replaces the banner stack, preserves messenger instance, and returns on Back', async () => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  const remove = jest.fn();
  const back = jest.spyOn(BackHandler, 'addEventListener').mockReturnValue({remove});
  try {
    await ReactTestRenderer.act(() => {renderer = ReactTestRenderer.create(<AppShell />);});
    await ReactTestRenderer.act(() => {pressByLabel(renderer, 'Radio');});
    const messenger = renderer.root.findByType(RadioScreen);
    expect(messenger.props.enableChatManagement).toBe(true);
    expect(messenger.props.settingsVisible).toBe(false);
    expect(renderer.root.findAllByType(CarMessagingStatusBanner)).toHaveLength(0);
    expect(renderer.root.findAllByType(RadioSpeechStatusBanner)).toHaveLength(0);
    expect(renderer.root.findAllByType(SpeechPttPanel)).toHaveLength(0);
    expect(visibleText(renderer)).not.toContain('Conversation router not yet connected');
    expect(visibleText(renderer)).not.toContain('Radio traffic uses the selected');
    await ReactTestRenderer.act(() => {messenger.props.onOpenRadioConnection();});
    expect(renderer.root.findByType(RadioMessagingSettingsScreen).props.page).toBe('connection');
    await ReactTestRenderer.act(() => {pressByLabel(renderer, 'Back to Radio');});
    expect(renderer.root.findByType(RadioScreen)).toBe(messenger);
    await ReactTestRenderer.act(() => {messenger.props.onOpenMessagingSettings();});
    expect(renderer.root.findByType(RadioScreen)).toBe(messenger);
    expect(renderer.root.findByType(RadioMessagingSettingsScreen)).toBeDefined();
    expect(renderer.root.findAllByType(CarMessagingStatusBanner)).toHaveLength(0);
    await ReactTestRenderer.act(() => {pressByLabel(renderer, 'Notifications and Android Auto');});
    expect(renderer.root.findAllByType(CarMessagingStatusBanner)).toHaveLength(1);
    await ReactTestRenderer.act(() => {pressByLabel(renderer, 'Back to Radio');});
    await ReactTestRenderer.act(() => {pressByLabel(renderer, 'Voice & audio');});
    expect(renderer.root.findAllByType(VoiceReadinessPanel)).toHaveLength(1);
    expect(visibleText(renderer)).toContain('Each verified chat also has its own auto-read preference and timed speech mute');
    await ReactTestRenderer.act(() => {pressByLabel(renderer, 'Back to Radio');});
    await ReactTestRenderer.act(() => {pressByLabel(renderer, 'Privacy and storage');});
    expect(visibleText(renderer)).toContain('does not prove verified membership');
    await ReactTestRenderer.act(() => {pressByLabel(renderer, 'Back to Radio');});
    await ReactTestRenderer.act(() => {pressByLabel(renderer, 'Advanced diagnostics');});
    expect(renderedTabs(renderer)).toHaveLength(5);
    expect(renderedTabs(renderer)[1].props.accessibilityState.selected).toBe(true);

    await ReactTestRenderer.act(() => {
      nativeOutboundDiagnostics.record('response-timeout', 'channel-text', {reason: 'timeout'});
    });
    expect(visibleText(renderer)).toContain('response-timeout');

    const handler = back.mock.calls[back.mock.calls.length - 1][1];
    await ReactTestRenderer.act(() => {expect(handler()).toBe(true);});
    expect(remove).toHaveBeenCalled();
    expect(renderer.root.findByType(RadioMessagingSettingsScreen).props.page).toBe('hub');
    await ReactTestRenderer.act(() => {pressByLabel(renderer, 'Back to Radio');});
    expect(renderer.root.findAllByType(RadioMessagingSettingsScreen)).toHaveLength(0);
    expect(renderer.root.findByType(RadioScreen)).toBe(messenger);

    await ReactTestRenderer.act(() => {messenger.props.onOpenMessagingSettings();});
    await ReactTestRenderer.act(() => {pressByLabel(renderer, 'Back to Radio');});
    expect(renderer.root.findByType(RadioScreen)).toBe(messenger);
    await ReactTestRenderer.act(() => {messenger.props.onOpenMessagingSettings();});
    await ReactTestRenderer.act(() => {pressByLabel(renderer, 'Contacts');});
    expect(renderer.root.findByType(RadioScreen)).toBe(messenger);
    expect(messenger.props.tabVisible).toBe(false);
    expect(renderer.root.findAllByType(SpeechPttPanel)).toHaveLength(0);
    await ReactTestRenderer.act(() => {pressByLabel(renderer, 'Radio');});
    expect(renderer.root.findAllByType(RadioMessagingSettingsScreen)).toHaveLength(0);
    expect(renderer.root.findByType(RadioScreen)).toBe(messenger);
    expect(messenger.props.tabVisible).toBe(true);
  } finally {
    if (renderer) {
      await ReactTestRenderer.act(() => {renderer.unmount();});
    }
    nativeOutboundDiagnostics.reset();
    back.mockRestore();
  }
});

test('direct composer voice setup dismisses keyboard and returns to same messenger',async()=>{
  let renderer!:ReactTestRenderer.ReactTestRenderer;
  const dismiss=jest.spyOn(Keyboard,'dismiss');
  try{
    await ReactTestRenderer.act(async()=>{renderer=ReactTestRenderer.create(<AppShell/>);});
    await ReactTestRenderer.act(async()=>{pressByLabel(renderer,'Radio');});
    const messenger=renderer.root.findByType(RadioScreen);
    await ReactTestRenderer.act(async()=>{messenger.props.onRoomKeyboardVisibilityChange(true);});
    await ReactTestRenderer.act(async()=>{pressByLabel(renderer,'Open direct voice setup fixture');});
    expect(dismiss).toHaveBeenCalled();
    expect(renderer.root.findByType(RadioMessagingSettingsScreen).props.page).toBe('ptt');
    expect(messenger.props.settingsVisible).toBe(true);
    await ReactTestRenderer.act(async()=>{pressByLabel(renderer,'Back to Radio');});
    expect(renderer.root.findByType(RadioScreen)).toBe(messenger);
    expect(messenger.props.settingsVisible).toBe(false);
    expect(renderer.root.findAllByType(RadioMessagingSettingsScreen)).toHaveLength(0);
  }finally{if(renderer)await ReactTestRenderer.act(async()=>{renderer.unmount();});dismiss.mockRestore();}
});

test('Convoy map opts into integrated microphone and retains ordinary navigation and selection', async () => {
  let renderer!: ReactTestRenderer.ReactTestRenderer;
  await ReactTestRenderer.act(() => {renderer = ReactTestRenderer.create(<AppShell />);});
  await ReactTestRenderer.act(() => {pressByLabel(renderer, 'Convoy');});
  const map = () => renderer.root.findByType(MapScreen);
  await ReactTestRenderer.act(() => {map().props.operationalControls.onOpenConvoy();});
  expect(visibleText(renderer)).toContain('Travel together. Stay informed.');
  await ReactTestRenderer.act(() => {pressByLabel(renderer, 'Back to map');});
  expect(map().props.operationalControls.integratedMicrophone).toBe(true);
  expect(map().props.operationalControls.onOpenRadio).toBeUndefined();
  expect(map().props.operationalControls.onManageMapPacks).toBeUndefined();
  expect(map().props.operationalControls.verifiedOperationalInput).toBeUndefined();
  expect(map().props.authorisedMembers).toEqual([]);
  expect(renderedTabs(renderer)[2].props.accessibilityState.selected).toBe(true);
  // This is an explicit scoped navigation request, not the microphone port.
  const scope = {radioId: 'touring-radio', channelGeneration: 'config:2:' + 'b'.repeat(64),
    channelIndex: '2', channelName: 'Bravo'};
  await ReactTestRenderer.act(() => {map().props.operationalControls.onOpenConversation(scope);});
  const radio = renderer.root.findByType(RadioScreen);
  expect(renderedTabs(renderer)[1].props.accessibilityState.selected).toBe(true);
  expect(radio.props.requestedConversation).toEqual(scope);
  await ReactTestRenderer.act(() => {radio.props.onConversationRequestHandled();});
  expect(radio.props.requestedConversation).toBeNull();
  await ReactTestRenderer.act(() => {pressByLabel(renderer, 'Convoy');});
  await ReactTestRenderer.act(() => {pressByLabel(renderer, 'Radio');});
  expect(renderer.root.findByType(RadioScreen)).toBe(radio);
  expect(radio.props.requestedConversation).toBeNull();
  expect(renderedTabs(renderer)[1].props.accessibilityState.selected).toBe(true);
  await ReactTestRenderer.act(() => {pressByLabel(renderer, 'Convoy');});
  expect(map().props.operationalControls.integratedMicrophone).toBe(true);
  await ReactTestRenderer.act(() => {renderer.unmount();});
});

 test('shared settings opens from Device and Convoy without replacing the map', async () => {
 let renderer!: ReactTestRenderer.ReactTestRenderer;
 await ReactTestRenderer.act(async () => {renderer = ReactTestRenderer.create(<AppShell />);});
 try {
 const map = renderer.root.findByType(MapScreen);
 await ReactTestRenderer.act(() => {map.props.operationalControls.onOpenApplicationSettings();});
 expect(renderer.root.findByType(RadioMessagingSettingsScreen).props.page).toBe('hub');
 await ReactTestRenderer.act(() => {pressByLabel(renderer, 'Voice & audio');});
 expect(renderer.root.findByType(VoiceReadinessPanel)).toBeDefined();
 await ReactTestRenderer.act(() => {pressByLabel(renderer, 'Close settings');});
 expect(renderer.root.findByType(MapScreen)).toBe(map);
 await ReactTestRenderer.act(() => {pressByLabel(renderer, 'Device');});
 await ReactTestRenderer.act(() => {pressByLabel(renderer, 'Application settings');});
 expect(renderer.root.findByType(RadioMessagingSettingsScreen).props.page).toBe('hub');
 await ReactTestRenderer.act(() => {pressByLabel(renderer, 'Close settings');});
 expect(renderer.root.findAllByType(RadioMessagingSettingsScreen)).toHaveLength(0);
 expect(renderedTabs(renderer)[4].props.accessibilityState.selected).toBe(true);
 } finally {await ReactTestRenderer.act(async () => {renderer.unmount();});}
 });
