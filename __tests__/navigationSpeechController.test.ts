import {NavigationSpeechController} from '../src/navigation/NavigationSpeechController';
import type {NavigationSpeechCue} from '../src/navigation/navigationLifecycle';

const cue = (id = 'turn-1', generation = 1): NavigationSpeechCue => ({
  planId: 'real-plan', generation, cueId: id, text: 'Turn left',
});
function fixture() {
  const pending: Array<(value: boolean) => void> = [];
  const port = {
    speakNavigationCue: jest.fn((_token: string, _text: string) => new Promise<boolean>(resolve => pending.push(resolve))),
    cancelNavigationCue: jest.fn(async (_token: string) => true),
  };
  return {port, pending, controller: new NavigationSpeechController(port)};
}
test('one cue per active plan generation, no repeat on GPS updates', () => {
  const {controller, port} = fixture();
  controller.update(cue(), true);
  controller.update({...cue()}, true);
  expect(port.speakNavigationCue).toHaveBeenCalledTimes(1);
  expect(port.speakNavigationCue.mock.calls[0][1]).toBe('Turn left');
  expect(port.cancelNavigationCue).not.toHaveBeenCalled();
});
test('GPS suspension cancels only the navigation token and never replays the cue', () => {
  const {controller, port} = fixture();
  controller.update(cue(), true);
  const token = port.speakNavigationCue.mock.calls[0][0];
  controller.update(null, false);
  expect(port.cancelNavigationCue).toHaveBeenCalledWith(token);
  controller.update(cue(), true);
  expect(port.speakNavigationCue).toHaveBeenCalledTimes(1);
});
test('muted, unavailable, background or busy cues do not become a backlog', async () => {
  const {controller, port, pending} = fixture();
  controller.update(cue(), false);
  controller.update(cue(), true);
  expect(port.speakNavigationCue).not.toHaveBeenCalled();
  controller.update(cue('turn-2'), true);
  pending[0](false);
  await Promise.resolve();
  await Promise.resolve();
  controller.update(cue('turn-2'), true);
  expect(port.speakNavigationCue).toHaveBeenCalledTimes(1);
});
test('replacement cancels exact old token and late completion cannot clear newer turn', async () => {
  const {controller, port, pending} = fixture();
  controller.update(cue(), true);
  const first = port.speakNavigationCue.mock.calls[0][0];
  controller.update(cue('turn-1', 2), true);
  const second = port.speakNavigationCue.mock.calls[1][0];
  expect(first).not.toBe(second);
  expect(port.cancelNavigationCue).toHaveBeenCalledWith(first);
  pending[0](true);
  await Promise.resolve();
  await Promise.resolve();
  controller.cancel();
  expect(port.cancelNavigationCue).toHaveBeenLastCalledWith(second);
});
test('malformed or excessive instructions fail closed', () => {
  const {controller, port} = fixture();
  controller.update({...cue(), text: ' '}, true);
  controller.update({...cue('second'), text: 'x'.repeat(501)}, true);
  expect(port.speakNavigationCue).not.toHaveBeenCalled();
});
