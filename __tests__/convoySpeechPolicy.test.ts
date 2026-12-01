import {ConvoySpeechPolicy} from '../src/speech/convoySpeechPolicy';
import type {BushMeshChannelMessage} from '../src/state/BushMeshContext';

const scope = {radioId: 'r', channelGeneration: 'config:1:a', channelIndex: '1', channelName: 'Alpha'};
const message: BushMeshChannelMessage = {id: '1', createdAt: new Date(1000).toISOString(),
  channelIndex: '1', channelName: 'Alpha', direction: 'received', status: 'confirmed', text: 'Hello',
  conversation: {...scope, provenance: 'local-observation', version: 1}};

it('preserves ordinary Radio policy outside Convoy and fails closed on entry', () => {
  const policy = new ConvoySpeechPolicy();
  const oldTicket = policy.ticket(message)!;
  expect(policy.permitsLegacyCriticalSpeech()).toBe(true);
  const owner = {};
  policy.activate(owner);
  expect(policy.permits(oldTicket, message)).toBe(false);
  expect(policy.ticket(message)).toBeNull();
  expect(policy.permitsLegacyCriticalSpeech()).toBe(false);
  policy.update(owner, scope, false);
  expect(policy.ticket(message)).not.toBeNull();
  expect(policy.ticket({...message, conversation: {...message.conversation!, channelGeneration: 'config:2:a'}})).toBeNull();
  expect(policy.ticket({...message, conversation: undefined})).toBeNull();
  policy.release(owner);
  expect(policy.ticket(message)).not.toBeNull();
});

it('invalidates queued speech throughout microphone capture without replay on release', () => {
  const policy = new ConvoySpeechPolicy();
  const owner = {};
  policy.activate(owner);
  policy.update(owner, scope, false);
  const ticket = policy.ticket(message)!;
  policy.setOrdinaryPlayback(true);
  expect(policy.hasOrdinaryPlayback()).toBe(true);
  policy.setCapture(owner, true);
  expect(policy.permits(ticket, message)).toBe(false);
  expect(policy.ticket(message)).toBeNull();
  policy.setCapture(owner, false);
  expect(policy.permits(ticket, message)).toBe(false);
  expect(policy.ticket(message)).not.toBeNull();
  policy.setOrdinaryPlayback(false);
  expect(policy.hasOrdinaryPlayback()).toBe(false);
});

it('rejects stale owner changes and invalidates queued work when settings open', () => {
  const policy = new ConvoySpeechPolicy();
  const first = {}, second = {};
  policy.activate(first);
  policy.update(first, scope, false);
  const ticket = policy.ticket(message)!;
  policy.activate(second);
  policy.release(first);
  policy.update(first, scope, false);
  expect(policy.ticket(message)).toBeNull();
  policy.update(second, scope, false);
  expect(policy.permits(ticket, message)).toBe(false);
  const newTicket = policy.ticket(message)!;
  policy.update(second, scope, true);
  expect(policy.permits(newTicket, message)).toBe(false);
});
