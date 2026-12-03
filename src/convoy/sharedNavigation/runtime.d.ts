import type {FieldLocationScope} from '../fieldLocation/fieldLocationScope';
import type {CryptoProvider} from '../../security/ports';
import type {BushMeshRouteWaypoint, BushMeshRouteRequest} from '../../navigation/offlineRouting';
export type Coordinate = Readonly<{latitude: number; longitude: number}>;
type Header = Readonly<{version: 1; planId: string; revision: number; issuedAtSeconds: number; validitySeconds: number}>;
type Plan = Readonly<{destination: Coordinate; stops: readonly Coordinate[]; datasetFingerprint: string | null; profile: 0|1|2|3; avoidanceMask: number}>;
export type DestinationEvent =
  | (Header & Plan & {kind: 'propose'})
  | (Header & Plan & {kind: 'replace'})
  | (Header & Plan & {kind: 'state-snapshot'});
export type WaypointEvent = Header & Omit<Plan,'stops'> & {kind: 'waypoint-propose'; stops: readonly []};
export type NavigationEvent = DestinationEvent | WaypointEvent
  | (Header & {kind: 'cancel'})
  | (Header & {kind: 'state-request'});
export type UnverifiedProvenance = Readonly<{kind: 'unverified-private-channel'; receivedAtMs: number}>;
export type ScopedNavigationEvent = Readonly<{scope: FieldLocationScope; event: NavigationEvent; provenance: UnverifiedProvenance}>;
// No verified constructor or authority variant is exported by this restricted module.
export type Proposal = Readonly<{event: NavigationEvent; conflict: boolean; scopeGeneration: number; provenance: UnverifiedProvenance}>;
type AcceptanceBase = Readonly<{provenance: 'unverified-private-channel'; scopeGeneration: number}>;
export type AcceptanceIntent = AcceptanceBase & (
  | Readonly<{kind: 'save-waypoint'; event: WaypointEvent}>
  | Readonly<{kind: 'plan-route'; event: DestinationEvent}>
);
export type SimulatedGuard = Readonly<{ordinaryIdle: boolean; inboxEmpty: boolean; credentialVerified: boolean; consentCurrent: boolean; commandQueueIdle: boolean; scopeCurrent: boolean}>;
export type CompatibilityHint = 'missing-dataset' | 'unknown' | 'matching-hint' | 'different-dataset';
export const PREFIX: 'BMN1:';
export const TEXT_MAX: 110;
export const BINARY_MAX: 163;
export function newPlanId(crypto: Pick<CryptoProvider,'randomBytes'>): string;
export function encode(event: NavigationEvent): Uint8Array;
export function decode(bytes: Uint8Array): NavigationEvent | null;
export function encodeText(event: NavigationEvent): string;
export function decodeText(text: string): NavigationEvent | null;
export function scopeKey(scope: FieldLocationScope, epoch?: boolean): string;
export function compatibility(remote: string | null, local: string | null): CompatibilityHint;
export class ProposalState {
  bind(scope: FieldLocationScope, consentAtMs: number): void;
  disconnect(): void;
  ingest(input: ScopedNavigationEvent, nowMs: number): 'wrong-scope'|'invalid'|'expired'|'request-only'|'obsolete'|'withdrawn'|'recovered'|'duplicate'|'conflict'|'capacity'|'proposal';
  proposals(nowMs: number): Proposal[];
  accept(planId: string, revision: number, scopeGeneration: number, nowMs: number): AcceptanceIntent | null;
}
export class LocalRecovery {
  bind(scope: FieldLocationScope): void;
  disconnect(): void;
  recordLocal(scope: FieldLocationScope,event: NavigationEvent,nowMs: number): boolean;
  prepareResponse(scope: FieldLocationScope,request: NavigationEvent,nowMs: number,explicitConsent: boolean): NavigationEvent | null;
}
export class AdmissionSimulator {
  bind(scope: FieldLocationScope): void;
  disconnect(): void;
  enqueue(scope: FieldLocationScope,event: NavigationEvent,nowMs: number): string;
  tick(scope: FieldLocationScope,nowMs: number,initial: SimulatedGuard,final: SimulatedGuard): string;
  snapshot(): {pending: number; recoveryCount: number; trace: {textBytes:number;commandBytes:number}[]};
}
export function routeIntent(intent: AcceptanceIntent): (Pick<BushMeshRouteRequest,'destination'> & {via: BushMeshRouteWaypoint[]}) | null;

/** Explicit waypoint intent input for the canonical addWaypoint/store.change path; no storage write. */
export function waypointIntent(intent: AcceptanceIntent): Coordinate | null;
