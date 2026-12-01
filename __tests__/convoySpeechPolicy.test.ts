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

it('Convoy speech admission is bounded to recent messages, throttled and not queued during playback', () => {
  const policy = new ConvoySpeechPolicy(), owner = {};
  policy.activate(owner);
  policy.update(owner, scope, false);
  expect(policy.admit(message, 1001)).not.toBeNull();
  expect(policy.admit({...message, id: 'burst'}, 1002)).toBeNull();
  policy.setOrdinaryPlayback(true);
  expect(policy.admit({...message, id: 'busy', createdAt: new Date(9002).toISOString()}, 9002)).toBeNull();
  policy.setOrdinaryPlayback(false);
  expect(policy.admit({...message, id: 'late'}, 16001)).toBeNull();
  expect(policy.admit({...message, id: 'future', createdAt: new Date(17000).toISOString()}, 16001)).toBeNull();
  const fresh = {...message, id: 'fresh', createdAt: new Date(16001).toISOString()};
  const ticket = policy.admit(fresh, 16001)!;
  expect(ticket).not.toBeNull();
  policy.setCapture(owner, true);
  expect(policy.permits(ticket, fresh)).toBe(false);
  policy.release(owner);
  expect(policy.admit(message, 99000)).not.toBeNull(); // Preserve ordinary Radio policy outside Convoy.
});
