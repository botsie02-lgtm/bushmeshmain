import React from 'react';
import TestRenderer, {act} from 'react-test-renderer';
import {TouchableOpacity, Text, TextInput, View, StyleSheet} from 'react-native';
import {
  ActiveDrivingGuidance, DestinationSheet, MapPresentationControls, NavigationAvailability,
  NavigationPanel, OfflineDestinationSearch, PositionIndicator, ResumeNavigation, RoutePreview, MapDemonstrationPanel,
  RouteProfileChoices, SharedDestinationReview, VehicleInformation,
} from '../src/convoy/navigationUI';
import type {BushMeshRouteEngineCapabilities, BushMeshRoutePlan} from '../src/navigation/offlineRouting';
import type {BushMeshRouteProgress} from '../src/navigation/routeProgress';

// TEST ONLY: no fixture is imported by production components.
const coordinate = {latitude: -37.5, longitude: 146.1};
const capabilities: BushMeshRouteEngineCapabilities = {profiles: ['car'], supportedAvoidances: [], worksOffline: true};
const maneuver = {id: 'turn', type: 'turn-left' as const, instruction: 'Turn left',
  coordinate, distanceFromRouteStartMeters: 100, distanceToNextMeters: 900, roadName: 'Fixture road'};
const plan: BushMeshRoutePlan = {id: 'fixture-route', engineId: 'test-only', engineVersion: 'test-only',
  createdAtMs: 1, profile: 'car', geometry: [coordinate, {...coordinate, longitude: 146.2}],
  maneuvers: [maneuver], distanceMeters: 1000, estimatedDurationSeconds: 300, sourceDataVersion: 'fixture-data'};
const progress: BushMeshRouteProgress = {status: 'on-route', nearestSegmentIndex: 0, segmentFraction: 0.1,
  crossTrackDistanceMeters: 0, distanceAlongRouteMeters: 100, remainingDistanceMeters: 900,
  distanceToDestinationMeters: 900, offRouteThresholdMeters: 25, nextManeuver: maneuver,
  distanceToNextManeuverMeters: 80, estimatedRemainingDurationSeconds: null};

let tree: TestRenderer.ReactTestRenderer | null;
const action = () => ({onPress: jest.fn()});
const text = () => tree!.root.findAllByType(Text).map(n => [n.props.children].flat(Infinity)
  .filter(v => typeof v === 'string' || typeof v === 'number').join('')).join(' ');
const button = (label: string) => tree!.root.findAllByType(TouchableOpacity).find(n => n.props.accessibilityLabel === label);
async function mount(element: React.ReactElement) {
  await act(async () => {tree = TestRenderer.create(element);});
}
async function update(element: React.ReactElement) {
  await act(async () => {tree!.update(element);});
}
async function press(label: string) {
  const node = button(label);
  expect(node).toBeDefined();
  expect(node!.props.disabled).not.toBe(true);
  await act(async () => {node!.props.onPress();});
}
function blocked(label: string) {
  expect(button(label)!.props.accessibilityState.disabled).toBe(true);
  expect(button(label)!.props.onPress).toBeUndefined();
}
afterEach(async () => {
  if (tree) await act(async () => tree!.unmount());
  tree = null;
});

test('mapped feature and coordinate selection preserve actual values and do not invoke actions on render', async () => {
  const navigate = action(), save = action(), share = action(), dismiss = action(), addStop = action();
  const view = (name: string | null) => <DestinationSheet appearance="night" coordinate={coordinate}
    name={name} navigate={navigate} share={share} save={save} addStop={addStop} dismiss={dismiss} shareScopeLabel="Fixture convoy"/>;
  await mount(view('Fixture feature'));
  expect(text()).toContain('Fixture feature');
  expect(text()).toContain('-37.50000, 146.10000');
  expect(navigate.onPress).not.toHaveBeenCalled();
  await press('Navigate');
  await press('Save waypoint');
  await press('Share destination');
  await press('Add stop');
  expect(navigate.onPress).toHaveBeenCalledTimes(1);
  expect(save.onPress).toHaveBeenCalledTimes(1);
  expect(share.onPress).toHaveBeenCalledTimes(1);
  expect(addStop.onPress).toHaveBeenCalledTimes(1);
  await update(view(null));
  expect(text()).toContain('Selected coordinate');
  expect(text()).not.toContain('Fixture feature');
});

test('invalid coordinates and missing share scope fail closed; absent actions do not render', async () => {
  const navigate = action(), share = action(), dismiss = action();
  await mount(<DestinationSheet appearance="night" coordinate={{latitude: NaN, longitude: 1}}
    name="Invalid" navigate={navigate} share={share} dismiss={dismiss}/>);
  blocked('Navigate'); blocked('Share destination');
  expect(button('Save waypoint')).toBeUndefined();
  expect(text()).toContain('Invalid selected coordinate');
  await update(<DestinationSheet appearance="night" coordinate={coordinate}
    name={null} navigate={navigate} share={share} dismiss={dismiss}/>);
  blocked('Share destination');
  expect(text()).toContain('Select and verify a sharing destination');
  expect(share.onPress).not.toHaveBeenCalled();
});

test('missing offline search data suppresses old results and input; selecting genuine supplied row is explicit', async () => {
  const select = action(), change = jest.fn();
  const view = (available: boolean, searching = false) => <OfflineDestinationSearch appearance="day"
    query="fixture" onQueryChange={change} available={available} searching={searching}
    rows={[{key: 'test', title: 'Fixture place', select}]}/>;
  await mount(view(false));
  expect(text()).toContain('Offline search data unavailable');
  expect(button('Fixture place')).toBeUndefined();
  expect(tree!.root.findByType(TextInput).props.editable).toBe(false);
  await update(view(true, true));
  expect(button('Fixture place')).toBeUndefined();
  await update(view(true));
  await act(async () => tree!.root.findByType(TextInput).props.onChangeText('new query'));
  expect(change).toHaveBeenCalledWith('new query');
  await press('Fixture place');
  expect(select.onPress).toHaveBeenCalledTimes(1);
});

test('basemap availability does not imply graph or search availability', async () => {
  await mount(<NavigationAvailability appearance="day" map={{available: true, label: 'Available'}}
    routing={{available: false, label: 'Missing graph'}} search={{available: false, label: 'Missing index'}}/>);
  expect(text()).toContain('Map: Available');
  expect(text()).toContain('Routing: Missing graph');
  expect(text()).toContain('Search: Missing index');
});

test('route preview is not active driving, and explicit start is gated on graph, capability and GPS', async () => {
  const start = action(), close = action();
  const view = (routingAvailable: boolean, positionEligible: boolean, route: BushMeshRoutePlan = plan) =>
    <RoutePreview appearance="night" plan={route} capabilities={capabilities}
      routingAvailable={routingAvailable} positionEligible={positionEligible} start={start} close={close}/>;
  await mount(view(false, true));
  blocked('Start navigation');
  expect(text()).not.toContain('5 min');
  await update(view(true, false));
  blocked('Start navigation');
  await update(view(true, true, {...plan, profile: '4wd-standard'}));
  blocked('Start navigation');
  await update(view(true, true));
  expect(text()).toContain('Route preview');
  expect(text()).not.toContain('Active navigation');
  expect(text()).toContain('5 min');
  expect(start.onPress).not.toHaveBeenCalled();
  await press('Start navigation');
  expect(start.onPress).toHaveBeenCalledTimes(1);
  await update(view(true, true, {...plan, estimatedDurationSeconds: null}));
  expect(text()).toContain('Estimated journey time: Unavailable');
});

test('profile controls include only genuinely supported offline profiles', async () => {
  const select = jest.fn();
  await mount(<RouteProfileChoices appearance="night" capabilities={capabilities} selected="car" onSelect={select}/>);
  expect(button('4WD standard')).toBeUndefined();
  expect(button('4WD conservative')).toBeUndefined();
  expect(button('Walking')).toBeUndefined();
  expect(button('Car')!.props.accessibilityState.selected).toBe(true);
  await press('Car');
  expect(select).toHaveBeenCalledWith('car');
  await update(<RouteProfileChoices appearance="night" capabilities={{...capabilities, worksOffline: false}}
    selected="car" onSelect={select}/>);
  expect(button('Car')).toBeUndefined();
});

test('stale GPS suspends manoeuvres and estimates; unknown ETA is not extrapolated', async () => {
  const cancel = action();
  const view = (eligible: boolean, routingAvailable = true, remainingDurationSeconds: number | null = null,
    p: BushMeshRouteProgress = progress) => <ActiveDrivingGuidance appearance="night" progress={p}
      positionEligible={eligible} routingAvailable={routingAvailable} remainingDurationSeconds={remainingDurationSeconds} cancel={cancel}/>;
  await mount(view(true));
  expect(text()).toContain('Turn left');
  expect(text()).toContain('Estimated time remaining: Unavailable');
  await update(view(true, true, 180));
  expect(text()).toContain('Estimated time remaining: 3 min');
  await update(view(false, true, 180));
  expect(text()).toContain('Guidance suspended');
  expect(text()).not.toContain('Turn left');
  expect(text()).not.toContain('3 min');
  expect(text()).toContain('Remaining distance: Unavailable');
  await update(view(true, false));
  expect(text()).toContain('Routing unavailable');
  await update(view(true, true, 180, {...progress, status: 'off-route'}));
  expect(text()).toContain('Off route');
  expect(text()).not.toContain('Turn left');
  await press('End navigation');
  expect(cancel.onPress).toHaveBeenCalledTimes(1);
});

test('resume is explicit and the canonical caller can block it', async () => {
  const resume = action(), cancel = action();
  await mount(<ResumeNavigation appearance="day" reason="Await current position"
    resume={{...resume, disabledReason: 'GPS required'}} cancel={cancel}/>);
  blocked('Resume navigation');
  await update(<ResumeNavigation appearance="day" reason="Ready to review" resume={resume} cancel={cancel}/>);
  expect(resume.onPress).not.toHaveBeenCalled();
  await press('Resume navigation');
  expect(resume.onPress).toHaveBeenCalledTimes(1);
});

test('position and stale vehicle details retain provenance, with unknown speed and heading', async () => {
  const follow = action(), close = action();
  await mount(<><PositionIndicator appearance="night" sourceLabel="Vehicle GPS" freshnessLabel="Stale" eligible={false}/>
    <VehicleInformation appearance="night" name="Fixture vehicle" provenanceLabel="Unverified field position"
      freshnessLabel="Stale" current={false} accuracyMeters={null} separationMeters={100}
      speedKmh={43} headingDegrees={45} follow={follow} close={close}/></>);
  expect(text()).toContain('Vehicle GPS');
  expect(text()).toContain('Position not suitable for navigation');
  expect(text()).toContain('Unverified field position');
  expect(text()).toContain('Speed: Unknown');
  expect(text()).toContain('Heading: Unknown');
  expect(text()).toContain('Separation: Unavailable');
  blocked('Follow vehicle');
});

test('unverified proposal never activates navigation and declining does not cancel local navigation', async () => {
  const accept = action(), decline = action(), cancel = action();
  const view = (mayAccept: boolean, visible: boolean) => <>
    <ActiveDrivingGuidance appearance="night" progress={progress} positionEligible routingAvailable
      remainingDurationSeconds={null} cancel={cancel}/>
    {visible ? <SharedDestinationReview appearance="night" scopeLabel="Fixture channel" kind="destination"
      coordinate={coordinate} name={null} mayAccept={mayAccept} acceptForReview={accept} decline={decline}/> : null}
  </>;
  await mount(view(false, true));
  expect(text()).toContain('Unverified private-channel proposal');
  blocked('Accept destination for review');
  expect(accept.onPress).not.toHaveBeenCalled();
  await update(view(true, true));
  expect(accept.onPress).not.toHaveBeenCalled();
  await press('Accept destination for review');
  await press('Decline proposal');
  expect(accept.onPress).toHaveBeenCalledTimes(1);
  expect(decline.onPress).toHaveBeenCalledTimes(1);
  await update(view(false, false));
  expect(text()).toContain('Active navigation');
  expect(cancel.onPress).not.toHaveBeenCalled();
});

test('navigation panel retains existing microphone outside scroll content and accessible minimum control sizes', async () => {
  const microphone = action(), close = action(), recentre = action(), day = action(), night = action();
  const view = (appearance: 'day' | 'night') => <NavigationPanel appearance={appearance}
    microphone={<TouchableOpacity accessibilityLabel="Existing microphone" onPress={microphone.onPress}><Text>Mic</Text></TouchableOpacity>}>
    <DestinationSheet appearance={appearance} coordinate={coordinate} name="Long fixture destination name" dismiss={close}/>
    <MapPresentationControls appearance={appearance} recentre={recentre} day={day} night={night}/>
  </NavigationPanel>;
  await mount(view('night'));
  const footer = tree!.root.findAllByType(View).find(n => n.props.testID === 'navigation-existing-microphone')!;
  expect(footer.findAllByType(TouchableOpacity).some(n => n.props.accessibilityLabel === 'Existing microphone')).toBe(true);
  const style = StyleSheet.flatten(button('Close destination')!.props.style);
  expect(style.minHeight).toBeGreaterThanOrEqual(48);
  expect(style.minWidth).toBeGreaterThanOrEqual(48);
  expect(button('Night style')!.props.accessibilityState.selected).toBe(true);
  await update(view('day'));
  expect(button('Day style')!.props.accessibilityState.selected).toBe(true);
  await press('Existing microphone');
  expect(microphone.onPress).toHaveBeenCalledTimes(1);
});

test('waypoint proposals explicitly save locally rather than start a route', async () => {
  const save = action(), decline = action();
  await mount(<SharedDestinationReview appearance="day" kind="waypoint" coordinate={coordinate}
    name={null} mayAccept acceptForReview={save} decline={decline}/>);
  expect(text()).toContain('Unverified private-channel proposal');
  expect(button('Accept destination for review')).toBeUndefined();
  expect(button('Start navigation')).toBeUndefined();
  expect(save.onPress).not.toHaveBeenCalled();
  await press('Save proposed waypoint');
  expect(save.onPress).toHaveBeenCalledTimes(1);
});

test('map-only demonstration preserves the microphone and local save while suppressing unsupported routing and search', async () => {
  const mic = action(), save = action(), navigate = action(), close = action(), select = action();
  await mount(<MapDemonstrationPanel appearance="night"
    microphone={<TouchableOpacity accessibilityLabel="Existing microphone" onPress={mic.onPress}><Text>Mic</Text></TouchableOpacity>}
    availability={{map: {available: true, label: 'Map ready'}, routing: {available: false, label: 'Missing graph'},
      search: {available: false, label: 'Missing index'}}}
    position={{sourceLabel: null, freshnessLabel: 'Unavailable', eligible: false}}
    search={{query: 'old', onQueryChange: jest.fn(), available: true, searching: false,
      rows: [{key: 'old', title: 'Old fixture result', select}]}}
    controls={{recentre: action()}}
    destination={{coordinate, name: null, dismiss: close, navigate, addStop: navigate, save}}
    route={{kind: 'none', notice: null}}/>);
  expect(button('Navigate')).toBeUndefined();
  expect(button('Add stop')).toBeUndefined();
  expect(button('Old fixture result')).toBeUndefined();
  expect(text()).toContain('Missing graph');
  expect(text()).toContain('Missing index');
  await press('Save waypoint');
  await press('Existing microphone');
  expect(save.onPress).toHaveBeenCalledTimes(1);
  expect(mic.onPress).toHaveBeenCalledTimes(1);
  expect(navigate.onPress).not.toHaveBeenCalled();
});

test('long labels and disabled explanations retain scalable wrapping and accessible action dimensions', async () => {
  const reason = 'The offline graph is unavailable for the currently selected destination and routing profile';
  const longName = 'A long destination label intended to remain readable with enlarged system fonts';
  const navigate = action();
  await mount(<DestinationSheet appearance="day" coordinate={coordinate} name={longName}
    navigate={navigate} navigationBlockedReason={reason} dismiss={action()}/>);
  expect(text()).toContain(longName);
  expect(text()).toContain(reason);
  blocked('Navigate');
  for (const node of tree!.root.findAllByType(Text)) {
    expect(node.props.allowFontScaling).not.toBe(false);
    expect(node.props.numberOfLines).toBeUndefined();
    expect(node.props.maxFontSizeMultiplier).toBeUndefined();
  }
  for (const label of ['Navigate', 'Close destination']) {
    const node = button(label)!;
    const style = StyleSheet.flatten(node.props.style);
    expect(style.minHeight).toBeGreaterThanOrEqual(48);
    expect(style.minWidth).toBeGreaterThanOrEqual(48);
  }
  expect(button('Navigate')!.props.accessibilityHint).toBe(reason);
  expect(navigate.onPress).not.toHaveBeenCalled();
});
