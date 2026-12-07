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
export type LocalNavigationOperation =
  | Readonly<{kind: 'save-waypoint'; coordinate: Coordinate}>
  | Readonly<{kind: 'plan-route'; destination: BushMeshRouteRequest['destination']; via: BushMeshRouteWaypoint[]}>;
/** Trusted local UI composition only; never construct from received data.
 * Dispatch must initiate the canonical local operation synchronously, not
 * enqueue a delayed action. The canonical owner must independently guard
 * async completion. This interface is not an authentication credential. */
export interface LocalAcceptancePort {
  nowMs(): number;
  isScopeCurrent(scope: FieldLocationScope): boolean;
  executeLocal(operation: LocalNavigationOperation): void;
}
declare const simulationEpisodeBrand: unique symbol;
export type SimulationRecoveryEpisode = Readonly<{[simulationEpisodeBrand]: true}>;
/** Simulator only. No operational recovery grant or persistence is installed. */
export function createSimulationRecoveryEpisode(): SimulationRecoveryEpisode;
export function graphCompatibilityHint(graphSha256: string | null): string | null;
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
  constructor(port?: LocalAcceptancePort);
  bind(scope: FieldLocationScope, consentAtMs: number): void;
  disconnect(): void;
  ingest(input: ScopedNavigationEvent, nowMs: number): 'wrong-scope'|'invalid'|'expired'|'request-only'|'obsolete'|'withdrawn'|'recovered'|'duplicate'|'conflict'|'capacity'|'proposal'|'unknown-recovery';
  proposals(nowMs: number): Proposal[];
  accept(scope: FieldLocationScope, planId: string, revision: number, scopeGeneration: number): 'dispatched'|'rejected';
}
export class LocalRecovery {
  constructor(episode?: SimulationRecoveryEpisode);
  bind(scope: FieldLocationScope): void;
  disconnect(): void;
  recordLocal(scope: FieldLocationScope,event: NavigationEvent,nowMs: number): boolean;
  prepareResponse(scope: FieldLocationScope,request: NavigationEvent,nowMs: number,explicitConsent: boolean): NavigationEvent | null;
}
export class AdmissionSimulator {
  constructor(episode?: SimulationRecoveryEpisode);
  bind(scope: FieldLocationScope): void;
  disconnect(): void;
  enqueue(scope: FieldLocationScope,event: NavigationEvent,nowMs: number): string;
  tick(scope: FieldLocationScope,nowMs: number,initial: SimulatedGuard,final: SimulatedGuard): string;
  snapshot(): {pending: number; recoveryCount: number; trace: {textBytes:number;commandBytes:number}[]};
}
