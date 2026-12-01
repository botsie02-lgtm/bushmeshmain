import type {MeshCoreInboundEnvelope} from '../../meshcore/meshcoreInboundInbox';
import type {ChatConfiguration} from '../../radio/chatManagement/chatPreferences';

/** Local receiver association only, not a transmitting-device identity. */
export type FieldLocationScope = {
  config: ChatConfiguration;
  incarnation: number;
  revision: number;
  epoch: number;
};

export function matchesConfirmedFieldObservation(scope: FieldLocationScope,
  envelope: MeshCoreInboundEnvelope, consentAtMs: number): boolean {
  const observation = envelope.observation;
  return scope.config.privateChannel &&
    Number.isSafeInteger(consentAtMs) && consentAtMs > 0 &&
    Number.isSafeInteger(envelope.receivedAtMs) && envelope.receivedAtMs >= consentAtMs &&
    envelope.message.channelIndex === String(scope.config.slot) &&
    observation?.radio === scope.config.radio &&
    observation.configurationId === scope.config.id &&
    observation.configurationName === scope.config.name &&
    observation.origin === 'queued-generation-unknown' &&
    observation.association?.version === 1 &&
    observation.association.evidence === 'post-empty-local-observation' &&
    observation.association.incarnation === scope.incarnation &&
    !observation.retentionReason;
}
