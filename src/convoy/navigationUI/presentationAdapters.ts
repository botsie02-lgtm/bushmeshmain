import type {MapCoordinate} from '../../maps/offlineMapPacks';
import type {BushMeshRouteEngineCapabilities, BushMeshRoutePlan} from '../../navigation/offlineRouting';
import type {BushMeshRouteProgress} from '../../navigation/routeProgress';
import type {
  ActiveDrivingGuidance, NavigationAvailability, PositionIndicator, RoutePreview,
  SharedDestinationReview, DestinationSheet, SearchResultRow,
} from './NavigationPresentation';

// Only the fields consumed by the presentation are constrained structurally.
// The canonical objects remain with their owners and are not copied into state.
type WithoutAppearance<T extends (props: never) => unknown> = Omit<Parameters<T>[0], 'appearance'>;
type DestinationProps = WithoutAppearance<typeof DestinationSheet>;
type AvailabilityProps = WithoutAppearance<typeof NavigationAvailability>;
type SharedProps = WithoutAppearance<typeof SharedDestinationReview>;
type CoordinateSelection = Pick<DestinationProps, 'coordinate' | 'name' | 'detail'>;
type FeatureProjection = {kind: string; featureId: string; coordinate: MapCoordinate; label: string | null};

function validCoordinate(point: MapCoordinate): boolean {
  return Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90 &&
    Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180;
}

export type MapSelection =
  | {kind: 'destination'; destination: CoordinateSelection; featureId: string | null}
  | {kind: 'vehicle'; featureId: string; layer: 'authorised-vehicle' | 'field-vehicle'};

/** Worker 1 RendererPressEvent -> selection, never a security/roster decision. */
export function projectMapHit(event: {
  rendererGeneration: number; coordinate: MapCoordinate; hits: readonly FeatureProjection[];
}, currentGeneration: number, gesture: 'press' | 'long-press'): MapSelection | null {
  if (event.rendererGeneration !== currentGeneration || !validCoordinate(event.coordinate)) return null;
  if (gesture === 'long-press') {
    return {kind: 'destination', destination: {coordinate: event.coordinate, name: null}, featureId: null};
  }
  // Respect the renderer's hit order; never reinterpret a diagnostic/route/self
  // marker as a destination, or pass it to a lower-priority authorised layer.
  const hit = event.hits[0];
  if (!hit || !validCoordinate(hit.coordinate) || !hit.featureId) return null;
  if (hit.kind === 'authorised-vehicle' || hit.kind === 'field-vehicle') {
    return {kind: 'vehicle', featureId: hit.featureId, layer: hit.kind};
  }
  if (hit.kind !== 'mapped-place' && hit.kind !== 'mapped-road' && hit.kind !== 'waypoint') return null;
  return {kind: 'destination', featureId: hit.featureId,
    destination: {coordinate: hit.coordinate, name: hit.label, detail: hit.kind === 'mapped-road' ? 'Mapped road' : undefined}};
}

type SearchProjection = MapCoordinate & {
  id: string; name: string; category: string; locality?: string;
  regionId: string; sourceDatasetId: string; sourceDatasetVersion: string;
  locationKind: string; access?: string;
};
// Lease identity and request generation come from the verified search owner.
// A matching dataset label alone is NOT proof of verification.
type SearchContext = {
  leaseKey: string; requestGeneration: number; regionId: string;
  datasetId: string; datasetVersion: string; verified: boolean;
};

function sameSearchContext(a: SearchContext, b: SearchContext | null): boolean {
  return !!b && a.verified && b.verified && !!a.leaseKey &&
    a.leaseKey === b.leaseKey && a.requestGeneration === b.requestGeneration &&
    a.regionId === b.regionId && a.datasetId === b.datasetId && a.datasetVersion === b.datasetVersion;
}

/** Worker 2 OfflineDestination rows; the owner supplies the actual active verified lease. */
export function projectSearchRows<T extends SearchProjection>(results: readonly T[],
  resultContext: SearchContext, currentContext: () => SearchContext | null,
  select: (result: T) => void): SearchResultRow[] {
  if (!sameSearchContext(resultContext, currentContext())) return [];
  const keys = new Set<string>();
  return results.flatMap(result => {
    if (!validCoordinate(result) || !result.id || !result.name.trim() || keys.has(result.id) ||
        result.regionId !== resultContext.regionId || result.sourceDatasetId !== resultContext.datasetId ||
        result.sourceDatasetVersion !== resultContext.datasetVersion ||
        (result.locationKind !== 'mapped-point' && result.locationKind !== 'representative-point')) return [];
    keys.add(result.id);
    const detail = [result.category, result.locality,
      result.locationKind === 'representative-point' ? 'Representative location' : null,
      result.access === 'restricted' ? 'Restricted access' : result.access === 'public' ? 'Mapped public access; verify conditions' : 'Access unknown'].filter(Boolean).join(' · ');
    return [{key: result.id, title: result.name, detail,
      select: {onPress: () => {
        if (sameSearchContext(resultContext, currentContext())) select(result);
      }}}];
  });
}

/** Coordinate entry uses Worker 2's canonical parser; works without a search index. */
export function projectCoordinateEntry(query: string,
  parse: (query: string) => MapCoordinate | null): CoordinateSelection | null {
  const point = parse(query);
  return point && validCoordinate(point) ? {coordinate: point, name: null, detail: 'User-entered coordinate'} : null;
}

type PositionProjection = {
  source: string; evidence: string; validity: string; freshness: string;
  sourceInstanceId: string; sessionGeneration: number; latitude: number | null; longitude: number | null;
};
type SelectedProjection<T extends PositionProjection> = {
  state: string; reason: string; activeSource: string | null; live: T | null; lastKnown: T | null;
};
const sourceLabels: Record<string, string> = {
  'android-gps': 'Phone GPS', 'meshcore-node-gps': 'Vehicle-node GPS',
  'meshcore-node-telemetry': 'Vehicle-node telemetry', 'configured-coordinate': 'Configured coordinate',
  simulated: 'Simulation',
};

/** Worker 4 selectedPosition plus Worker 3's actual eligibleNavigationFix result.
 * This function never derives eligibility from latitude, age or a preference. */
export function projectPosition<T extends PositionProjection>(selected: SelectedProjection<T> | null,
  eligibleFix: {sourceInstanceId: string; sessionGeneration: number; latitude: number; longitude: number} | null):
  WithoutAppearance<typeof PositionIndicator> {
  const live = selected?.live;
  const observation = live ?? selected?.lastKnown;
  const eligible = !!live && !!eligibleFix && selected?.state === 'live' &&
    selected.activeSource === 'android-gps' && live.source === 'android-gps' &&
    live.evidence === 'android-native-fix' && live.validity === 'valid' && live.freshness === 'live' &&
    live.sourceInstanceId === eligibleFix.sourceInstanceId && live.sessionGeneration === eligibleFix.sessionGeneration &&
    live.latitude === eligibleFix.latitude && live.longitude === eligibleFix.longitude && validCoordinate(eligibleFix);
  return {sourceLabel: observation ? sourceLabels[observation.source] ?? 'Unknown position source' : null,
    freshnessLabel: !observation ? 'Unavailable' : !live ? 'Last known' :
      selected?.state === 'conflicting' ? 'Conflicting' : live.freshness === 'live' && live.validity === 'valid' ? 'Current observation' :
        live.freshness === 'stale' ? 'Stale' : 'Not current',
    eligible, detail: selected?.reason.replace(/-/g, ' ') ?? null};
}

// Readiness is supplied separately for each capability by its canonical owner.
// A package receipt, coverage rectangle or map-ready flag cannot establish graph readiness.
export function projectAvailability(input: {
  map: {ready: boolean; reason: string}; routing: {ready: boolean; reason: string};
  search: {ready: boolean; reason: string};
}): AvailabilityProps {
  const row = (value: {ready: boolean; reason: string}) =>
    ({available: value.ready, label: value.ready ? 'Available' : 'Unavailable', detail: value.reason});
  return {map: row(input.map), routing: row(input.routing), search: row(input.search)};
}

export function datasetCompatibilityNotice(hint: 'missing-dataset' | 'unknown' | 'matching-hint' | 'different-dataset'): string {
  switch (hint) {
    case 'missing-dataset': return 'Local routing dataset unavailable';
    case 'different-dataset': return 'Different routing dataset; local route may differ';
    case 'matching-hint': return 'Dataset fingerprint hint matches; local compatibility still requires verification';
    default: return 'Dataset compatibility unknown';
  }
}

type RouteSessionProjection = {
  status: string; navigating: boolean; activePlan: BushMeshRoutePlan | null;
  progress: BushMeshRouteProgress | null; errorMessage: string | null;
  startNavigation: (expectedPlanId: string) => boolean; clearRoute: () => Promise<void>;
};
type RouteInputs = {
  session: RouteSessionProjection; capabilities: BushMeshRouteEngineCapabilities | null;
  graphReady: boolean; positionEligible: boolean; datasetCompatible: boolean;
};
export type RoutePresentation =
  | {kind: 'none'; notice: string | null}
  | {kind: 'preview'; props: WithoutAppearance<typeof RoutePreview>}
  | {kind: 'active'; props: WithoutAppearance<typeof ActiveDrivingGuidance>};

function readyForRoute(input: RouteInputs): boolean {
  const plan = input.session.activePlan;
  return !!plan && input.graphReady && input.datasetCompatible && !!input.capabilities?.worksOffline &&
    input.capabilities.profiles.includes(plan.profile);
}

/** Worker 3 owns lifecycle and identity. No new route state, ETA or resume policy. */
export function projectRoute(read: () => RouteInputs, onFailure: (message: string) => void): RoutePresentation {
  const input = read(), session = input.session, plan = session.activePlan;
  if (!plan) return {kind: 'none', notice: session.errorMessage};
  const cancel = {onPress: () => {
    const current = read().session;
    if (current.activePlan?.id === plan.id && current.navigating === session.navigating &&
        (current.navigating || current.status === 'preview')) {
      void current.clearRoute().catch(() => onFailure('Route cancellation failed'));
    }
  }};
  if (session.navigating) {
    return {kind: 'active', props: {progress: session.progress,
      positionEligible: input.positionEligible && session.status !== 'position-unavailable',
      routingAvailable: readyForRoute(input),
      // Worker 3's inspected session has no authoritative remaining-duration field.
      remainingDurationSeconds: null, statusDetail: session.errorMessage, cancel}};
  }
  if (session.status !== 'preview') return {kind: 'none', notice: session.errorMessage};
  return {kind: 'preview', props: {plan, capabilities: input.capabilities,
    routingAvailable: readyForRoute(input), positionEligible: input.positionEligible,
    coverageDetail: input.datasetCompatible ? null : 'Routing dataset incompatible or unverified',
    close: cancel, start: {onPress: () => {
      const current = read();
      if (current.session.navigating || current.session.status !== 'preview' ||
          current.session.activePlan?.id !== plan.id || !current.positionEligible ||
          !readyForRoute(current) || !current.session.startNavigation(plan.id)) {
        onFailure('Route preview changed or navigation is unavailable');
      }
    }}}};
}

// Minimal structural constraints on Worker 5 Proposal, not another wire protocol.
type ProposalProjection = {
  event: {kind: string; planId: string; revision: number; destination?: MapCoordinate};
  conflict: boolean; scopeGeneration: number; provenance: {kind: string};
};
type AcceptanceProjection = {
  kind: string; provenance: string; scopeGeneration: number; event: {planId: string; revision: number};
};
export function projectSharedProposal<P extends ProposalProjection, I extends AcceptanceProjection>(
  proposal: P, options: {
    scopeLabel: string | null; compatibility: Parameters<typeof datasetCompatibilityNotice>[0];
    readProposals: () => readonly P[]; mayAccept: () => boolean; localNavigating: () => boolean;
    accept: (planId: string, revision: number, scopeGeneration: number, nowMs: number) => I | null;
    now: () => number; reviewDestination: (intent: I) => void; saveWaypoint: (intent: I) => void;
    dismiss: () => void; onFailure: (message: string) => void;
  }): SharedProps | null {
  const event = proposal.event;
  const waypoint = event.kind === 'waypoint-propose';
  if ((!waypoint && !['propose', 'replace', 'state-snapshot'].includes(event.kind)) ||
      proposal.provenance.kind !== 'unverified-private-channel' || !event.destination ||
      !validCoordinate(event.destination)) return null;
  const same = (p: P) => p.event.planId === event.planId && p.event.revision === event.revision &&
    p.event.kind === event.kind && p.scopeGeneration === proposal.scopeGeneration &&
    p.provenance.kind === 'unverified-private-channel' && !p.conflict;
  const canAccept = () => !proposal.conflict && options.mayAccept() &&
    (waypoint || !options.localNavigating()) && options.readProposals().some(same);
  return {scopeLabel: options.scopeLabel, kind: waypoint ? 'waypoint' : 'destination',
    coordinate: event.destination, name: null, reviewDetail: proposal.conflict ? 'Conflicting proposal; acceptance unavailable' :
      !waypoint && options.localNavigating() ? 'Finish or end your local route before reviewing a different destination' :
        datasetCompatibilityNotice(options.compatibility),
    mayAccept: canAccept(), decline: {onPress: options.dismiss}, acceptForReview: {onPress: () => {
      if (!canAccept()) {options.onFailure('Proposal is no longer eligible'); return;}
      const intent = options.accept(event.planId, event.revision, proposal.scopeGeneration, options.now());
      if (!intent || intent.provenance !== 'unverified-private-channel' ||
          intent.scopeGeneration !== proposal.scopeGeneration || intent.event.planId !== event.planId ||
          intent.event.revision !== event.revision || intent.kind !== (waypoint ? 'save-waypoint' : 'plan-route')) {
        options.onFailure('Proposal acceptance rejected'); return;
      }
      if (waypoint) options.saveWaypoint(intent);
      else options.reviewDestination(intent);
    }}};
}

/** First map demonstration: hide unsupported operations, including routing-dependent stops. */
export function projectDestination(selection: CoordinateSelection, actions: Pick<DestinationProps,
  'navigate' | 'share' | 'save' | 'addStop' | 'dismiss' | 'shareScopeLabel'>,
  readiness: {routingReady: boolean; positionEligible: boolean; supportsStops: boolean; sharingReady: boolean}): DestinationProps {
  return {...selection, dismiss: actions.dismiss, save: actions.save,
    navigate: readiness.routingReady ? actions.navigate : undefined,
    addStop: readiness.routingReady && readiness.supportsStops ? actions.addStop : undefined,
    share: readiness.sharingReady && actions.shareScopeLabel ? actions.share : undefined,
    shareScopeLabel: readiness.sharingReady ? actions.shareScopeLabel : null,
    navigationBlockedReason: !readiness.positionEligible ? 'Current navigation position required' : null};
}
