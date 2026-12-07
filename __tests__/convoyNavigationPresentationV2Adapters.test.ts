import {
  projectMapHit, projectSearchRows, projectCoordinateEntry, projectPosition, projectAvailability,
  datasetCompatibilityNotice, projectRoute, projectSharedProposal, projectDestination,
} from '../src/convoy/navigationUI/presentationAdapters';
import type {BushMeshRoutePlan, BushMeshRouteEngineCapabilities} from '../src/navigation/offlineRouting';

const point = {latitude: -37.5, longitude: 146.1};
const hit = {kind: 'mapped-place', featureId: 'fixture', coordinate: point, label: 'Fixture'};
test('renderer hit generation and layer boundaries', () => {
  const event = {rendererGeneration: 2, coordinate: point, hits: [hit]};
  expect(projectMapHit(event, 1, 'press')).toBeNull();
  expect(projectMapHit(event, 2, 'press')).toMatchObject({kind: 'destination', featureId: 'fixture'});
  expect(projectMapHit(event, 2, 'long-press')).toMatchObject({kind: 'destination', featureId: null, destination: {name: null}});
  expect(projectMapHit({...event, hits: [{...hit, kind: 'diagnostic-vehicle'}, hit]}, 2, 'press')).toBeNull();
  expect(projectMapHit({...event, hits: [{...hit, kind: 'field-vehicle'}]}, 2, 'press')).toEqual({kind: 'vehicle', featureId: 'fixture', layer: 'field-vehicle'});
  expect(projectMapHit({...event, coordinate: {latitude: NaN, longitude: 1}}, 2, 'long-press')).toBeNull();
});
test('search rows are tied to current verified lease, dataset and request; old callbacks cannot select', () => {
  const context = {leaseKey: 'fixture', requestGeneration: 1, regionId: 'r', datasetId: 'd', datasetVersion: 'v', verified: true};
  let current = context;
  const result = {...point, id: 'a', name: 'Fixture', category: 'road', regionId: 'r', sourceDatasetId: 'd',
    sourceDatasetVersion: 'v', locationKind: 'representative-point'};
  const select = jest.fn();
  const rows = projectSearchRows([result, result, {...result, id: 'b', sourceDatasetVersion: 'old'}], context, () => current, select);
  expect(rows).toHaveLength(1);
  expect(rows[0].detail).toContain('Representative location');
  rows[0].select.onPress();
  expect(select).toHaveBeenCalledWith(result);
  current = {...context, requestGeneration: 2};
  rows[0].select.onPress();
  expect(select).toHaveBeenCalledTimes(1);
  expect(projectSearchRows([result], context, () => current, select)).toEqual([]);
  current = {...context, verified: false};
  expect(projectSearchRows([result], context, () => current, select)).toEqual([]);
});
test('coordinate entry delegates to canonical parser, independent of index', () => {
  const parse = jest.fn(() => point);
  expect(projectCoordinateEntry('-37.5,146.1', parse)).toMatchObject({coordinate: point, name: null});
  expect(parse).toHaveBeenCalledWith('-37.5,146.1');
  expect(projectCoordinateEntry('invalid', () => null)).toBeNull();
});
test('selected position needs matching canonical eligibility; node and stale observations cannot activate', () => {
  const observation = {...point, source: 'android-gps', evidence: 'android-native-fix', validity: 'valid',
    freshness: 'live', sourceInstanceId: 'fixture', sessionGeneration: 1};
  const selected = {state: 'live', reason: 'preferred-source-available', activeSource: 'android-gps',
    live: observation, lastKnown: null};
  expect(projectPosition(selected, observation).eligible).toBe(true);
  expect(projectPosition(selected, null).eligible).toBe(false);
  expect(projectPosition(selected, {...observation, sessionGeneration: 2}).eligible).toBe(false);
  expect(projectPosition({...selected, state: 'historical', live: null, lastKnown: observation}, observation)).toMatchObject({eligible: false, freshnessLabel: 'Last known'});
  expect(projectPosition({...selected, activeSource: 'meshcore-node-gps',
    live: {...observation, source: 'meshcore-node-gps'}}, observation).eligible).toBe(false);
});
test('independent readiness and compatibility hints never imply genuine routing', () => {
  const result = projectAvailability({map: {ready: true, reason: 'Map'},
    routing: {ready: false, reason: 'Graph missing'}, search: {ready: false, reason: 'Index missing'}});
  expect(result.map.available).toBe(true);
  expect(result.routing.available).toBe(false);
  expect(result.search.available).toBe(false);
  expect(datasetCompatibilityNotice('matching-hint')).toContain('still requires verification');
});
const plan: BushMeshRoutePlan = {id: 'fixture', engineId: 'fixture', engineVersion: 'fixture', createdAtMs: 1,
  profile: 'car', geometry: [point, point], maneuvers: [], distanceMeters: 10, estimatedDurationSeconds: 10,
  sourceDataVersion: null};
const capabilities: BushMeshRouteEngineCapabilities = {worksOffline: true, profiles: ['car'], supportedAvoidances: []};
test('canonical lifecycle and guarded preview start and cancellation', () => {
  const startNavigation = jest.fn(() => true), clearRoute = jest.fn(async () => undefined), fail = jest.fn();
  const session = {status: 'preview', navigating: false, activePlan: plan, progress: null, errorMessage: null,
    startNavigation, clearRoute};
  let current = {session, capabilities, graphReady: true, datasetCompatible: true, positionEligible: true};
  const preview = projectRoute(() => current, fail);
  expect(preview.kind).toBe('preview');
  if (preview.kind !== 'preview') throw Error('Expected preview');
  expect(startNavigation).not.toHaveBeenCalled();
  current = {...current, datasetCompatible: false};
  preview.props.start.onPress();
  expect(startNavigation).not.toHaveBeenCalled();
  current = {...current, datasetCompatible: true};
  preview.props.start.onPress();
  expect(startNavigation).toHaveBeenCalledWith('fixture');
  current = {...current, session: {...session, activePlan: {...plan, id: 'new'}}};
  preview.props.close.onPress();
  expect(clearRoute).not.toHaveBeenCalled();
  current = {...current, session: {...session, navigating: true, status: 'ready'}};
  preview.props.close.onPress();
  expect(clearRoute).not.toHaveBeenCalled();
  const active = projectRoute(() => current, fail);
  expect(active.kind).toBe('active');
  if (active.kind !== 'active') throw Error('Expected active');
  expect(active.props.remainingDurationSeconds).toBeNull();
  active.props.cancel.onPress();
  expect(clearRoute).toHaveBeenCalledTimes(1);
});
test('shared acceptance rechecks exact scope, generation, conflict and local route before synchronous dispatch', () => {
  const scope = {config: {id: 'fixture', radio: 'radio', slot: 1, name: 'Fixture', privateChannel: true},
    incarnation: 1, revision: 2, epoch: 3};
  const proposal = {event: {kind: 'propose', planId: 'p', revision: 1, destination: point},
    conflict: false, scopeGeneration: 3, provenance: {kind: 'unverified-private-channel'}};
  let proposals = [proposal], navigating = false, scopeCurrent = true;
  const accept = jest.fn((): 'dispatched' | 'rejected' => 'dispatched');
  const dismiss = jest.fn(), onFailure = jest.fn();
  const view = projectSharedProposal(proposal, {scope, scopeLabel: 'Fixture', compatibility: 'unknown',
    readProposals: () => proposals, mayAccept: () => true, localNavigating: () => navigating,
    isScopeCurrent: () => scopeCurrent, accept, dismiss, onFailure})!;
  expect(accept).not.toHaveBeenCalled();
  navigating = true;
  view.acceptForReview!.onPress();
  expect(accept).not.toHaveBeenCalled();
  navigating = false;
  proposals = [{...proposal, scopeGeneration: 4}];
  view.acceptForReview!.onPress();
  expect(accept).not.toHaveBeenCalled();
  proposals = [{...proposal, conflict: true}];
  view.acceptForReview!.onPress();
  expect(accept).not.toHaveBeenCalled();
  proposals = [proposal];
  scopeCurrent = false;
  view.acceptForReview!.onPress();
  expect(accept).not.toHaveBeenCalled();
  scopeCurrent = true;
  accept.mockReturnValueOnce('rejected');
  view.acceptForReview!.onPress();
  expect(accept).toHaveBeenCalledWith(scope, 'p', 1, 3);
  expect(onFailure).toHaveBeenLastCalledWith('Proposal acceptance rejected');
  view.acceptForReview!.onPress();
  expect(accept).toHaveBeenCalledTimes(2);
  view.decline.onPress();
  expect(dismiss).toHaveBeenCalledTimes(1);
  expect(accept).toHaveBeenCalledTimes(2);
});
test('first map demonstration retains local waypoint action without routing or sharing', () => {
  const action = {onPress: jest.fn()};
  const props = projectDestination({coordinate: point, name: null},
    {dismiss: action, save: action, navigate: action, addStop: action, share: action, shareScopeLabel: 'fixture'},
    {routingReady: false, positionEligible: false, supportsStops: false, sharingReady: false});
  expect(props.save).toBe(action);
  expect(props.navigate).toBeUndefined();
  expect(props.addStop).toBeUndefined();
  expect(props.share).toBeUndefined();
});
