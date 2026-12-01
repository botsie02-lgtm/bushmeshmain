import {ConvoyMembershipService} from '../src/convoy/membership/ConvoyMembershipService';
import {MemoryConvoyMembershipStore} from '../src/convoy/membership/store';
import type {ConvoySecurityV1Port, VerifiedLocalGroup} from '../src/convoy/membership/securityV1';
import {emptyConvoyMembershipSnapshot} from '../src/convoy/membership/model';
import type {JoinRequestState} from '../src/convoy/membership/model';

const now = 1_000_000;
async function fixture(createdAt: number, state: JoinRequestState = 'pending') {
  const store = new MemoryConvoyMembershipStore();
  await store.save({
    ...emptyConvoyMembershipSnapshot(),
    convoys: [{convoyId: 'convoy', groupId: 'bmg1_testgroup', displayName: 'Test convoy',
      ownerDeviceId: 'owner', createdAt: 1}],
    requests: [{id: 'request', convoyId: 'convoy', deviceId: 'peer',
      fingerprint: 'peer-fingerprint', createdAt, state}],
  });
  const verified = {
    identity: {deviceId: 'owner', fingerprint: 'owner-fingerprint'},
    group: {members: [{deviceId: 'owner', identityFingerprint: 'owner-fingerprint',
      role: 'leader', state: 'active'}]},
  } as unknown as VerifiedLocalGroup;
  const security = {
    verifyLocalGroup: jest.fn(async () => verified),
    assertTrustedPeer: jest.fn(async () => ({})),
  } as unknown as ConvoySecurityV1Port;
  return {store, service: new ConvoyMembershipService(security, store, () => now)};
}

describe('join approval time boundary', () => {
  it('records fresh approval but does not add a member', async () => {
    const {service} = await fixture(now - 599_999);
    expect((await service.approveJoinRequest('request')).state).toBe('approved-awaiting-security');
    expect(await service.resolveAuthorized('convoy', 'peer')).toBeNull();
  });

  it.each([now - 600_000, now - 600_001, now + 5001])(
    'rejects an out-of-window pending request (%s)', async createdAt => {
      const {service, store} = await fixture(createdAt);
      await expect(service.approveJoinRequest('request')).rejects.toMatchObject({code: 'INVALID_INPUT'});
      expect((await store.load()).requests[0].state).toBe('pending');
    },
  );

  it('rejects expired approval retries without restoring access', async () => {
    const {service} = await fixture(now - 600_000, 'approved-awaiting-security');
    await expect(service.approveJoinRequest('request')).rejects.toMatchObject({code: 'INVALID_INPUT'});
    expect(await service.resolveAuthorized('convoy', 'peer')).toBeNull();
  });
});
