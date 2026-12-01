import {observeOperationalRoster} from '../src/convoy/membership/operationalRoster';
import type {ActiveConvoyMember} from '../src/convoy/membership/ConvoyMembershipService';
import type {AuthorizedConvoyMembership} from '../src/app/activeContext/operationalConvoy';
import type {DeviceIdentity} from '../src/security/types';

const selected: AuthorizedConvoyMembership = {
  convoyId: 'bmc1_test', displayName: 'Test convoy', localIdentityRef: 'local',
  authorizationState: 'authorized', verifiedBy: 'security-v1',
  membershipRecordRef: 'security-v1:bmg1_test:1',
};
const local: ActiveConvoyMember = {
  deviceId: 'local', identityFingerprint: 'fingerprint', role: 'owner',
  securityGroupRole: 'leader', state: 'active', presence: 'disconnected',
};
function fixture() {
  let listener: (() => void) | undefined;
  const unsubscribe = jest.fn();
  const identity = {currentIdentity: jest.fn(async () => ({
    deviceId: 'local', fingerprint: 'fingerprint', keyEpoch: 1,
  } as DeviceIdentity))};
  const source = {
    resolveAuthorized: jest.fn(async (): Promise<AuthorizedConvoyMembership | null> => selected),
    listMembers: jest.fn(async (): Promise<readonly ActiveConvoyMember[]> => [local]),
    subscribeInvalidations: jest.fn((callback: () => void) => {
      listener = callback;
      return unsubscribe;
    }),
  };
  return {source, identity, unsubscribe, invalidate: () => listener?.()};
}

describe('operational roster observation (not telemetry authority)', () => {
  it('returns current membership without granting telemetry authority', async () => {
    const f = fixture();
    const result = await observeOperationalRoster(f.source, f.identity, selected);
    expect(result?.members).toEqual([local]);
    expect(result?.telemetryAuthority).toBe('unavailable');
    expect(f.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('rejects a stale or revoked membership after reading the roster', async () => {
    const f = fixture();
    f.source.resolveAuthorized.mockResolvedValueOnce(selected).mockResolvedValueOnce(null);
    expect(await observeOperationalRoster(f.source, f.identity, selected)).toBeNull();
    expect(f.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('rejects an epoch change during the read', async () => {
    const f = fixture();
    f.source.resolveAuthorized.mockResolvedValueOnce(selected).mockResolvedValueOnce({
      ...selected, membershipRecordRef: 'security-v1:bmg1_test:2',
    });
    expect(await observeOperationalRoster(f.source, f.identity, selected)).toBeNull();
  });

  it('rejects an invalidation even when the epoch is unchanged', async () => {
    const f = fixture();
    f.source.listMembers.mockImplementationOnce(async () => {
      f.invalidate();
      return [local];
    });
    expect(await observeOperationalRoster(f.source, f.identity, selected)).toBeNull();
  });

  it('rejects a rotated local identity', async () => {
    const f = fixture();
    f.identity.currentIdentity.mockResolvedValueOnce({
      deviceId: 'local', fingerprint: 'fingerprint', keyEpoch: 1,
    } as DeviceIdentity).mockResolvedValueOnce({
      deviceId: 'local', fingerprint: 'new-fingerprint', keyEpoch: 2,
    } as DeviceIdentity);
    expect(await observeOperationalRoster(f.source, f.identity, selected)).toBeNull();
  });

  it('rejects duplicate, missing or revoked local roster entries', async () => {
    const f = fixture();
    for (const members of [[local, local], [], [{...local, state: 'revoked' as const}]]) {
      f.source.listMembers.mockResolvedValueOnce(members);
      expect(await observeOperationalRoster(f.source, f.identity, selected)).toBeNull();
    }
  });

  it('fails closed when the protected reader throws', async () => {
    const f = fixture();
    f.source.listMembers.mockRejectedValueOnce(new Error('storage unavailable'));
    expect(await observeOperationalRoster(f.source, f.identity, selected)).toBeNull();
    expect(f.unsubscribe).toHaveBeenCalledTimes(1);
  });
});
