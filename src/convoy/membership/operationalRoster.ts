import {checkedMembership} from '../../app/activeContext/operationalConvoy';
import type {AuthorizedConvoyMembership} from '../../app/activeContext/operationalConvoy';
import type {DeviceIdentity} from '../../security/types';
import type {ActiveConvoyMember, ConvoyMembershipService} from './ConvoyMembershipService';

type RosterReader = Pick<ConvoyMembershipService,
  'resolveAuthorized' | 'listMembers' | 'subscribeInvalidations'>;
type IdentityReader = {currentIdentity(): Promise<DeviceIdentity>};

/**
 * Current Security v1 membership observation only. NOT a telemetry authority:
 * no signed remote role chain, protocol node binding or delivery proof exists.
 * Consumers must discard on invalidation and resolve again for each operation.
 */
export type OperationalRosterObservation = {
  membership: AuthorizedConvoyMembership;
  localFingerprint: string;
  localKeyEpoch: number;
  members: readonly ActiveConvoyMember[];
  telemetryAuthority: 'unavailable';
};

export async function observeOperationalRoster(
  source: RosterReader,
  identity: IdentityReader,
  selected: Pick<AuthorizedConvoyMembership, 'convoyId' | 'localIdentityRef' | 'membershipRecordRef'>,
): Promise<OperationalRosterObservation | null> {
  let invalidated = false;
  const unsubscribe = source.subscribeInvalidations(() => {invalidated = true;});
  try {
    const beforeIdentity = await identity.currentIdentity();
    const before = checkedMembership(
      await source.resolveAuthorized(selected.convoyId, beforeIdentity.deviceId),
      selected.convoyId, selected.localIdentityRef,
    );
    if (!before || before.membershipRecordRef !== selected.membershipRecordRef ||
      !Number.isSafeInteger(beforeIdentity.keyEpoch) || beforeIdentity.keyEpoch < 1) {
      return null;
    }
    const members = await source.listMembers(before.convoyId);
    const after = checkedMembership(
      await source.resolveAuthorized(before.convoyId, before.localIdentityRef),
      before.convoyId, before.localIdentityRef,
    );
    const afterIdentity = await identity.currentIdentity();
    if (invalidated || !after || after.membershipRecordRef !== before.membershipRecordRef ||
      afterIdentity.deviceId !== beforeIdentity.deviceId ||
      afterIdentity.fingerprint !== beforeIdentity.fingerprint ||
      afterIdentity.keyEpoch !== beforeIdentity.keyEpoch ||
      new Set(members.map(member => member.deviceId)).size !== members.length ||
      !members.some(member => member.deviceId === afterIdentity.deviceId &&
        member.identityFingerprint === afterIdentity.fingerprint && member.state === 'active')) {
      return null;
    }
    return {
      membership: after,
      localFingerprint: afterIdentity.fingerprint,
      localKeyEpoch: afterIdentity.keyEpoch,
      members: members.map(member => ({...member})),
      telemetryAuthority: 'unavailable',
    };
  } catch {
    // No cached roster may survive a failed protected read.
    return null;
  } finally {
    unsubscribe();
  }
}
