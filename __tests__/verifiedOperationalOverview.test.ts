import {evaluateVerifiedOperationalOverview, type VerifiedOperationalInput} from '../src/convoy/verifiedOperationalOverview';

const now = 1_000_000;
function input(age = 0, accuracy: number | undefined = 10): VerifiedOperationalInput {
  const member = {deviceId: 'remote', fingerprint: 'fp-remote', nodeId: 2, label: 'Bravo',
    orderIndex: 1, role: 1, state: 'active' as const};
  const local = {deviceId: 'local', fingerprint: 'fp-local', nodeId: 1, label: 'Alpha',
    orderIndex: 0, role: 0, state: 'active' as const};
  const position = {latitude: -37.02, longitude: 145, receivedAtMs: now - age,
    headingDegrees: null, accuracyMeters: accuracy};
  return {
    roster: {verifiedBy: 'security-group-and-node-bindings', convoyId: 'convoy', protocolConvoyId: 1,
      securityGroupId: 'group', currentEpoch: 1, localDeviceId: 'local', localFingerprint: 'fp-local',
      localNodeId: 1, revision: 'r1', members: [local, member]},
    projectionRosterRevision: 'r1',
    projection: {convoyId: 'convoy', securityGroupId: 'group', currentEpoch: 1, generatedAtMs: now,
      members: [{...member, presence: age > 300000 ? 'disconnected' : age > 120000 ? 'stale' : 'live',
        position, lastAuthenticatedAtMs: now - age}], mapMembers: [{id: 'remote', label: 'Bravo', position}]},
    localFix: {providerId: 'android-gps', fix: {latitude: -37, longitude: 145, timestampMs: now, accuracyMeters: 10}},
    formation: {members: [{id: 'self', kind: 'self', label: 'You'}, {id: 'remote', kind: 'vehicle', label: 'Bravo'}],
      cautionGapMeters: 600, criticalGapMeters: 1000},
  };
}

test('rejects stale, mismatched or invalidated projections', () => {
  expect(evaluateVerifiedOperationalOverview(null, now)).toBeNull();
  const data = input();
  expect(evaluateVerifiedOperationalOverview(data, now + 10001)).toBeNull();
  expect(evaluateVerifiedOperationalOverview({...data, projectionRosterRevision: 'r0'}, now)).toBeNull();
  expect(evaluateVerifiedOperationalOverview({...data, projection: {...data.projection, currentEpoch: 0}}, now)).toBeNull();
});

test('requires current authenticated positions and known accuracy for gap classification', () => {
  expect(evaluateVerifiedOperationalOverview(input(), now)?.gaps[0].decision.state).toBe('critical');
  const noAccuracy = input();
  const row = noAccuracy.projection.members[0];
  noAccuracy.projection = {...noAccuracy.projection, members: [{...row, position: {...row.position!, accuracyMeters: undefined}}]};
  expect(evaluateVerifiedOperationalOverview(noAccuracy, now)?.gaps[0].decision.state).toBe('unknown');
  expect(evaluateVerifiedOperationalOverview(input(180000), now)?.gaps[0].decision.distanceMeters).toBeNull();
  const wrong = input();
  wrong.projection = {...wrong.projection, members: [{...wrong.projection.members[0], fingerprint: 'impostor'}]};
  expect(evaluateVerifiedOperationalOverview(wrong, now)?.gaps[0].decision.state).toBe('unknown');
  const staleSelf = input();
  staleSelf.localFix = {providerId: 'android-gps', fix: {...staleSelf.localFix!.fix!, timestampMs: now - 31000}};
  expect(evaluateVerifiedOperationalOverview(staleSelf, now)?.gaps[0].decision.state).toBe('unknown');
});

test('loss, stale position and recovery update status without inventing separation', () => {
  const lost = evaluateVerifiedOperationalOverview(input(700000), now)!;
  expect(lost.members[0]).toMatchObject({contact: 'no-current-contact', position: 'lost'});
  expect(lost.gaps[0].decision.state).toBe('unknown');
  const stale = evaluateVerifiedOperationalOverview(input(180000), now)!;
  expect(stale.members[0]).toMatchObject({contact: 'no-recent-update', position: 'stale'});
  const recovered = evaluateVerifiedOperationalOverview(input(), now)!;
  expect(recovered.members[0]).toMatchObject({contact: 'current-update', position: 'live'});
  const revoked = input();
  revoked.roster = {...revoked.roster, members: revoked.roster.members.map(m => m.deviceId === 'remote' ? {...m, state: 'revoked'} : m)};
  expect(evaluateVerifiedOperationalOverview(revoked, now)).toEqual({members: [], gaps: []});
});

test('channel-only map positions and unrecognised member rows never become authenticated members or trusted gaps', () => {
  const data = input();
  const known = data.projection.members[0];
  const fieldOnly = {...known, deviceId: 'channel-only', fingerprint: 'unverified', nodeId: 99,
    label: 'Unverified radio vehicle'};
  data.projection = {...data.projection, members: [fieldOnly],
    mapMembers: [{id: 'channel-only', label: fieldOnly.label, position: fieldOnly.position},
      {id: known.deviceId, label: known.label, position: known.position}]};
  const result = evaluateVerifiedOperationalOverview(data, now)!;
  expect(result.members).toEqual([expect.objectContaining({id: known.deviceId, contact: 'not-observed', position: 'missing'})]);
  expect(result.gaps[0].decision.state).toBe('unknown');
  expect(result.gaps[0].estimatedMeters).toBeNull();
  data.formation = {...data.formation, members: [...data.formation.members, {id: 'channel-only', label: 'Unverified', kind: 'vehicle'}]};
  expect(evaluateVerifiedOperationalOverview(data, now)?.gaps).toEqual([]);
});
