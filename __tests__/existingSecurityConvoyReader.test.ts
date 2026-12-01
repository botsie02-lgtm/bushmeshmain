import {composeExistingSecurityV1ConvoyReader, ProtectedActiveConvoySelectionStore} from '../src/convoy/membership/existingSecurityReader';
import {ConvoyMembershipService} from '../src/convoy/membership/ConvoyMembershipService';
import {SecureConvoyMembershipStore} from '../src/convoy/membership/store';
import {SecurityV1ConvoyMembershipAdapter} from '../src/convoy/membership/securityV1';
import {GroupKeyManager, DirectSessionManager} from '../src/security';
import {restoreActiveConvoy, selectionFor} from '../src/app/activeContext/operationalConvoy';
import {createSecurityNode} from './securityTestHelpers';

describe('existing Security v1 reader integration (test providers only)', () => {
  it('does not create an identity or accept a non-durable provider', async () => {
    const node = createSecurityNode();
    await expect(composeExistingSecurityV1ConvoyReader(node, false)).rejects.toThrow(/durable/i);
    await expect(composeExistingSecurityV1ConvoyReader(node, true)).rejects.toBeDefined();
    expect(await node.metadata.getIdentity()).toBeNull();
  });

  it('reopens a protected selection and rejects a missing epoch key', async () => {
    const node = createSecurityNode();
    const local = await node.identity.loadOrCreate();
    const groups = new GroupKeyManager(node.crypto, node.secrets, node.metadata, node.identity, node.trust, node.versions, node.clock);
    const sessions = new DirectSessionManager(node.crypto, node.secrets, node.metadata, node.identity, node.trust, node.versions, node.clock);
    const adapter = new SecurityV1ConvoyMembershipAdapter(node.crypto, node.identity, node.metadata, node.secrets, node.trust, groups, sessions);
    const service = new ConvoyMembershipService(adapter, new SecureConvoyMembershipStore(node.secrets), () => node.clock.now());
    const entry = await service.createConvoy('High Country');
    const reader = await composeExistingSecurityV1ConvoyReader(node, true);
    const authorized = await reader.directory.resolveAuthorized(entry.convoyId, local.deviceId);
    expect(authorized).not.toBeNull();
    expect(await reader.directory.resolveAuthorized(entry.convoyId, 'radio-identity')).toBeNull();
    await reader.selectionStore.save(selectionFor(authorized!));
    const restart = await composeExistingSecurityV1ConvoyReader(node, true);
    expect(await restoreActiveConvoy(restart.selectionStore, restart.directory, local.deviceId)).toEqual(authorized);
    const listener = jest.fn();
    const unsubscribe = restart.directory.subscribeInvalidations!(listener);
    await node.secrets.deleteSecret('group/' + entry.groupId + '/epoch-1');
    restart.invalidate();
    expect(listener).toHaveBeenCalledTimes(1);
    expect(await restoreActiveConvoy(restart.selectionStore, restart.directory, local.deviceId)).toBeNull();
    expect(await restart.selectionStore.load()).toBeNull();
    unsubscribe();
  });

  it('rejects corrupted protected selection data without granting access', async () => {
    const node = createSecurityNode();
    const store = new ProtectedActiveConvoySelectionStore(node.secrets, false);
    await node.secrets.setSecret('bushmesh/convoy/active-selection/v1', new Uint8Array([123, 125]));
    await expect(store.load()).rejects.toThrow(/invalid/i);
    expect(store.isDurable()).toBe(false);
  });
});
