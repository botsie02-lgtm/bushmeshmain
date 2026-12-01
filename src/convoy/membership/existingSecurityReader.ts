import type {ActiveConvoySelectionStore, ActiveConvoySelectionV1, AuthorizedConvoyDirectory} from '../../app/activeContext/operationalConvoy';
import {isActiveConvoySelection} from '../../app/activeContext/operationalConvoy';
import {Buffer} from 'buffer';
import {IdentityManager, PeerTrustManager, DirectSessionManager, GroupKeyManager, securityV1VersionPolicy} from '../../security';
import type {CryptoProvider, SecurityMetadataStore, SecureSecretStore} from '../../security/ports';
import {ConvoyMembershipService} from './ConvoyMembershipService';
import {SecureConvoyMembershipStore} from './store';
import {SecurityV1ConvoyMembershipAdapter} from './securityV1';

/** Use the existing protected secret-store domain, not radio preferences.
 * A selection is only a hint; restoreActiveConvoy must revalidate authorization. */
export class ProtectedActiveConvoySelectionStore implements ActiveConvoySelectionStore {
  private readonly key = 'bushmesh/convoy/active-selection/v1';
  constructor(private readonly secrets: SecureSecretStore, private readonly durable: boolean) {}
  isDurable(): boolean {return this.durable;}
  async load(): Promise<unknown> {
    const raw = await this.secrets.getSecret(this.key);
    if (!raw) return null;
    try {
      if (raw.length > 1024) throw new Error('Oversized active convoy selection');
      const value: unknown = JSON.parse(Buffer.from(raw).toString('utf8'));
      if (!isActiveConvoySelection(value)) throw new Error('Invalid active convoy selection');
      return value;
    } finally {
      raw.fill(0);
    }
  }
  async save(value: ActiveConvoySelectionV1): Promise<void> {
    if (!isActiveConvoySelection(value)) throw new Error('Invalid active convoy selection');
    const raw = new Uint8Array(Buffer.from(JSON.stringify(value), 'utf8'));
    try {await this.secrets.setSecret(this.key, raw);}
    finally {raw.fill(0);}
  }
  clear(): Promise<void> {return this.secrets.deleteSecret(this.key);}
}

type ExistingSecurityPorts = {crypto: CryptoProvider; metadata: SecurityMetadataStore; secrets: SecureSecretStore};

/**
 * Composition/qualification boundary for an already provisioned and independently
 * approved Security v1 provider (e.g. createAndroidProductionSecurity's result).
 * NOT a runtime factory or hardware attestation. Never generates an identity,
 * exposes membership mutations, registers native packages or substitutes crypto.
 * The caller must own one provider and propagate all security invalidations.
 */
export async function composeExistingSecurityV1ConvoyReader(ports: ExistingSecurityPorts,
  durable: boolean): Promise<{
    directory: AuthorizedConvoyDirectory;
    selectionStore: ActiveConvoySelectionStore;
    currentIdentity: SecurityV1ConvoyMembershipAdapter['currentIdentity'];
    invalidate: () => void;
  }> {
  const {crypto, metadata, secrets} = ports;
  if (!durable) throw new Error('Reviewed durable Security v1 storage is required');
  const identity = new IdentityManager(crypto, metadata);
  // current() verifies public identity integrity, but does not check opaque
  // handle presence. Reuse the existing provider's handle checks without
  // calling loadOrCreate(), which could create a replacement identity.
  const currentIdentity = async () => {
    const first = await identity.current();
    const handles = await metadata.getIdentityKeyHandles();
    if (!handles || handles.keyEpoch !== first.keyEpoch ||
      handles.signingPrivateKey.algorithm !== 'Ed25519' ||
      handles.signingPrivateKey.purpose !== 'identity-signing' ||
      handles.agreementPrivateKey.algorithm !== 'X25519' ||
      handles.agreementPrivateKey.purpose !== 'identity-agreement' ||
      !await crypto.hasPrivateKey(handles.signingPrivateKey) ||
      !await crypto.hasPrivateKey(handles.agreementPrivateKey)) {
      throw new Error('Current Security v1 private handles unavailable');
    }
    const after = await identity.current();
    if (after.deviceId !== first.deviceId || after.fingerprint !== first.fingerprint ||
      after.keyEpoch !== first.keyEpoch) throw new Error('Security identity changed');
    return after;
  };
  await currentIdentity();
  const trust = new PeerTrustManager(crypto, metadata, identity);
  const groups = new GroupKeyManager(crypto, secrets, metadata, identity, trust, securityV1VersionPolicy);
  const sessions = new DirectSessionManager(crypto, secrets, metadata, identity, trust, securityV1VersionPolicy);
  const adapter = new SecurityV1ConvoyMembershipAdapter(crypto, identity, metadata, secrets, trust, groups, sessions);
  const store = new SecureConvoyMembershipStore(secrets, durable);
  await store.load();
  const service = new ConvoyMembershipService(adapter, store);
  const directory: AuthorizedConvoyDirectory = {
    async listAuthorized(local) {
      try {
        const before = await currentIdentity();
        if (before.deviceId !== local) return [];
        const values = await service.listAuthorized(local);
        const after = await currentIdentity();
        return before.fingerprint === after.fingerprint && before.keyEpoch === after.keyEpoch ? values : [];
      } catch {return [];}
    },
    async resolveAuthorized(convoy, local) {
      try {
        const before = await currentIdentity();
        if (before.deviceId !== local) return null;
        const value = await service.resolveAuthorized(convoy, local);
        const after = await currentIdentity();
        return before.fingerprint === after.fingerprint && before.keyEpoch === after.keyEpoch ? value : null;
      } catch {return null;}
    },
    subscribeInvalidations: listener => service.subscribeInvalidations(listener),
  };
  return {
    directory,
    selectionStore: new ProtectedActiveConvoySelectionStore(secrets, durable),
    currentIdentity,
    invalidate: () => service.notifySecurityInvalidation(),
  };
}
