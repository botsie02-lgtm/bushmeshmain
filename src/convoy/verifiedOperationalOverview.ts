import {distanceMeters, getConvoyFreshness} from './convoy';
import {getConvoyGapDecision, type ConvoyGapDecision} from './gapMonitor';
import {normalizeConvoyFormationPlan, type ConvoyFormationPlan} from './formation';
import {isFreshAndroidFix, TELEMETRY_MAX_ACCURACY_M, TELEMETRY_MAX_FIX_AGE_MS} from './verifiedTelemetry/cadence';
import type {AndroidTelemetryFix, VerifiedTelemetryProjection, VerifiedTelemetryRoster} from './verifiedTelemetry/contracts';
import type {ConvoyMapFix} from '../maps/convoyMapModel';

/** Integration input from the canonical security/telemetry owner only. It
 * MUST be captured against the same current roster revision and immediately
 * withdrawn on invalidation. Never construct it from legacy contacts, map
 * markers, channel messages, simulations or a locally parsed wire packet. */
export type VerifiedOperationalInput = {
  roster: VerifiedTelemetryRoster;
  projection: VerifiedTelemetryProjection;
  projectionRosterRevision: string;
  localFix: AndroidTelemetryFix | null;
  formation: ConvoyFormationPlan;
};

type MemberStatus = {
  id: string; label: string;
  contact: 'not-observed' | 'current-update' | 'no-recent-update' | 'no-current-contact';
  position: 'missing' | 'live' | 'recent' | 'stale' | 'lost';
  lastAuthenticatedAtMs: number | null;
};
type Gap = {aheadId: string; behindId: string; decision: ConvoyGapDecision; estimatedMeters: number | null};
export type VerifiedOperationalOverview = {members: MemberStatus[]; gaps: Gap[]};

function qualityFix(fix: ConvoyMapFix | null | undefined, now: number): fix is ConvoyMapFix & {accuracyMeters: number} {
  return !!fix && Number.isFinite(fix.latitude) && Math.abs(fix.latitude) <= 90 &&
    Number.isFinite(fix.longitude) && Math.abs(fix.longitude) <= 180 &&
    Number.isSafeInteger(fix.receivedAtMs) && fix.receivedAtMs >= 0 &&
    fix.receivedAtMs <= now && now - fix.receivedAtMs <= TELEMETRY_MAX_FIX_AGE_MS &&
    typeof fix.accuracyMeters === 'number' && Number.isFinite(fix.accuracyMeters) &&
    fix.accuracyMeters >= 0 && fix.accuracyMeters <= TELEMETRY_MAX_ACCURACY_M;
}

/** Presentation adapter, not a second position/recovery/alert engine. Reuses
 * explicit formation order, canonical gap decisions and freshness functions.
 * Protocol v1 currently omits remote accuracy in the verified projection,
 * which intentionally leaves separation unavailable, not guessed. */
export function evaluateVerifiedOperationalOverview(input: VerifiedOperationalInput | null,
  now: number): VerifiedOperationalOverview | null {
  if (!input || !Number.isSafeInteger(now) || now < 0) return null;
  const {roster, projection, projectionRosterRevision, localFix, formation} = input;
  if (roster.verifiedBy !== 'security-group-and-node-bindings' ||
      projection.convoyId !== roster.convoyId || projection.securityGroupId !== roster.securityGroupId ||
      projection.currentEpoch !== roster.currentEpoch || projectionRosterRevision !== roster.revision ||
      !Number.isSafeInteger(projection.generatedAtMs) || projection.generatedAtMs > now ||
      now - projection.generatedAtMs > 10000) return null;
  const current = roster.members.filter(member => member.state === 'active');
  const members: MemberStatus[] = [];
  const fixes = new Map<string, ConvoyMapFix & {accuracyMeters: number}>();
  const self = localFix?.providerId === 'android-gps' ? localFix.fix : null;
  if (self && self.timestampMs <= now && isFreshAndroidFix(self, now) &&
      current.some(member => member.deviceId === roster.localDeviceId && member.fingerprint === roster.localFingerprint)) {
    const fix = {latitude: self.latitude, longitude: self.longitude, receivedAtMs: self.timestampMs,
      headingDegrees: self.headingDegrees ?? null, accuracyMeters: self.accuracyMeters};
    if (qualityFix(fix, now)) fixes.set(roster.localDeviceId, fix);
  }
  for (const member of current) {
    if (member.deviceId === roster.localDeviceId) continue;
    const row = projection.members.find(item => item.deviceId === member.deviceId &&
      item.fingerprint === member.fingerprint && item.nodeId === member.nodeId);
    const observed = row?.lastAuthenticatedAtMs;
    const last = typeof observed === 'number' && Number.isSafeInteger(observed) && observed >= 0 && observed <= now ? observed : null;
    const age = last === null ? Infinity : now - last;
    const fix = row?.position;
    const validTime = !!fix && Number.isFinite(fix.latitude) && Math.abs(fix.latitude) <= 90 &&
      Number.isFinite(fix.longitude) && Math.abs(fix.longitude) <= 180 && Number.isSafeInteger(fix.receivedAtMs) && fix.receivedAtMs >= 0 && fix.receivedAtMs <= now;
    members.push({id: member.deviceId, label: member.label,
      lastAuthenticatedAtMs: last,
      contact: last === null ? 'not-observed' : age <= 120000 ? 'current-update' :
        age <= 300000 ? 'no-recent-update' : 'no-current-contact',
      position: validTime && last !== null && fix!.receivedAtMs <= last ? getConvoyFreshness(fix!.receivedAtMs, now) : 'missing'});
    if (last !== null && row?.presence === 'live' && qualityFix(fix, now) && fix.receivedAtMs === last) {
      fixes.set(member.deviceId, fix);
    }
  }
  const plan = normalizeConvoyFormationPlan(formation);
  const ids = plan.members.map(member => member.kind === 'self' ? roster.localDeviceId : member.id);
  const caution = plan.cautionGapMeters ?? 600, critical = plan.criticalGapMeters ?? 1000;
  const gaps: Gap[] = [];
  if (Number.isFinite(caution) && Number.isFinite(critical) && caution > 0 && critical > caution &&
      new Set(ids).size === ids.length && ids.every(id => current.some(member => member.deviceId === id))) {
    for (let i = 1; i < ids.length; i++) {
      const a = fixes.get(ids[i - 1]), b = fixes.get(ids[i]);
      const estimatedMeters = a && b ? distanceMeters(a, b) : null;
      // Classify the conservative minimum horizontal separation, not an
      // optimistic point estimate. Unknown error cannot become a warning.
      const lower = a && b && estimatedMeters !== null ? Math.max(0, estimatedMeters - a.accuracyMeters - b.accuracyMeters) : null;
      gaps.push({aheadId: ids[i - 1], behindId: ids[i], estimatedMeters,
        decision: getConvoyGapDecision({distanceMeters: lower, freshness: 'live', cautionMeters: caution, criticalMeters: critical})});
    }
  }
  return {members, gaps};
}
