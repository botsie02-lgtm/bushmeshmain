import {OperationalMessageWindow} from '../src/convoy/operationalMessageWindow';
import type {BushMeshChannelMessage} from '../src/state/BushMeshContext';
const scope = {radioId: 'r', channelGeneration: 'config:1:a', channelIndex: '1', channelName: 'Alpha'};
const message = (id: string, at = 1001, patch: Partial<BushMeshChannelMessage> = {}): BushMeshChannelMessage => ({
  id, createdAt: new Date(at).toISOString(), channelIndex: '1', channelName: 'Alpha',
  text: 'Hazard ahead', direction: 'received', status: 'accepted',
  conversation: {...scope, version: 1, provenance: 'local-observation'}, ...patch,
});

describe('operational message window', () => {
  let window: OperationalMessageWindow;
  beforeEach(() => {window = new OperationalMessageWindow(); window.reset(scope, 1000);});
  it('admits only new received messages in the exact locally associated conversation', () => {
    expect(window.consume([
      message('old', 999),
      message('wrong', 1001, {conversation: {...scope, channelGeneration: 'config:2:a', version: 1, provenance: 'local-observation'}}),
      message('unowned', 1001, {conversation: undefined}),
      message('sent', 1001, {direction: 'sent'}),
    ], 1002, 8000, true)).toBeNull();
    expect(window.consume([message('good')], 1002, 8000, true)).toMatchObject({id: 'good', sender: 'Sender unverified'});
  });
  it('suppresses duplicates, throttles bursts and does not replay during microphone capture', () => {
    expect(window.consume([message('a')], 1002, 4000, true)?.id).toBe('a');
    expect(window.consume([message('b', 1003)], 1004, 4000, true)).toBeNull();
    expect(window.consume([message('a'), message('b', 1003)], 6000, 4000, true)).toBeNull();
    expect(window.consume([message('c', 6001)], 6002, 4000, false)).toBeNull();
    expect(window.consume([message('c', 6001)], 6003, 4000, true)).toBeNull();
    expect(window.consume([message('d', 6004)], 6005, 4000, true)?.id).toBe('d');
  });
  it('does not replay messages after changing scope or reopening', () => {
    window.reset(scope, 2000);
    expect(window.consume([message('old')], 2001, 8000, true)).toBeNull();
    window.reset(null, 2002);
    expect(window.consume([message('new', 2003)], 2004, 8000, true)).toBeNull();
  });
});
