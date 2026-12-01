import {matchesConfirmedFieldObservation, type FieldLocationScope} from '../src/convoy/fieldLocation/fieldLocationScope';
import {InboundConversationBoundary} from '../src/radio/chatManagement/InboundConversationBoundary';
import {defaultChatPreferences} from '../src/radio/chatManagement/chatPreferences';
import type {MeshCoreInboundEnvelope, MeshCoreInboundObservation} from '../src/meshcore/meshcoreInboundInbox';

const config = {id: 'a'.repeat(64), radio: 'local-radio', slot: 2, name: 'Convoy', privateChannel: true};
const scope: FieldLocationScope = {config, epoch: 3, incarnation: 2, revision: 1};
const consent = 1_800_000_000_000;
const observation: MeshCoreInboundObservation = {
  version: 1, source: 'native-session', origin: 'queued-generation-unknown',
  radio: config.radio, configurationId: config.id, configurationName: config.name,
  timestamp: null, snr: null, pathLength: null,
  association: {version: 1, evidence: 'post-empty-local-observation', incarnation: 2},
};
function envelope(patch: Partial<MeshCoreInboundObservation> = {}): MeshCoreInboundEnvelope {
  return {receivedAtMs: consent + 1,
    message: {channelIndex: '2', text: 'test'} as MeshCoreInboundEnvelope['message'],
    observation: {...observation, ...patch}};
}
describe('local field location scope (not sender authentication)', () => {
  it('accepts only an associated observation from the consent lifetime', () => {
    expect(matchesConfirmedFieldObservation(scope, envelope(), consent)).toBe(true);
    expect(matchesConfirmedFieldObservation(scope, {...envelope(), receivedAtMs: consent - 1}, consent)).toBe(false);
    expect(matchesConfirmedFieldObservation(scope, {...envelope(), observation: undefined}, consent)).toBe(false);
    expect(matchesConfirmedFieldObservation({...scope, config: {...config, privateChannel: false}}, envelope(), consent)).toBe(false);
  });
  it('rejects wrong slot, radio, configuration, incarnation and possible retention replay', () => {
    const wrong = [
      envelope({radio: 'another-radio'}),
      envelope({configurationId: 'b'.repeat(64)}),
      envelope({configurationName: 'Other'}),
      envelope({association: undefined}),
      envelope({association: {...observation.association!, incarnation: 1}}),
      envelope({retentionReason: 'possible-cleared-record-replay'}),
      {...envelope(), message: {...envelope().message, channelIndex: '3'}},
    ];
    wrong.forEach(e => expect(matchesConfirmedFieldObservation(scope, e, consent)).toBe(false));
  });
  it('requires queue-empty evidence and invalidates the captured revision on loss, reinstall or clear', () => {
    const boundary = new InboundConversationBoundary();
    const entries = {[config.id]: {...defaultChatPreferences, configuration: config, incarnation: 2, retired: false}};
    const install = () => boundary.install(config.radio, 3, [config], entries);
    const empty = () => {boundary.startRead(config.radio, 3); boundary.emptyReply(config.radio, 3);};
    const capture = () => boundary.capturePrivateScope(config.radio, 3, config.id);
    install();
    expect(capture()).toBeNull();
    empty();
    const first = capture()!;
    expect(first.incarnation).toBe(2);
    expect(boundary.isCurrent(config.radio, 3, config.id, 2, first.revision)).toBe(true);
    boundary.loseEvidence();
    expect(capture()).toBeNull();
    expect(boundary.isCurrent(config.radio, 3, config.id, 2, first.revision)).toBe(false);
    empty();
    const second = capture()!;
    install();
    empty();
    expect(boundary.isCurrent(config.radio, 3, config.id, 2, second.revision)).toBe(false);
    expect(boundary.capturePrivateScope(config.radio, 4, config.id)).toBeNull();
    boundary.clear();
    expect(capture()).toBeNull();
  });
});
