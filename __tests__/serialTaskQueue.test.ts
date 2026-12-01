import {SerialTaskQueue} from '../src/meshcore/serialTaskQueue';

describe('SerialTaskQueue', () => {
  test('runs tasks one at a time in enqueue order', async () => {
    const queue = new SerialTaskQueue();
    const order: string[] = [];

    let releaseFirst!: () => void;
    const firstGate = new Promise<void>(resolve => {
      releaseFirst = resolve;
    });

    const first = queue.enqueue('first', async () => {
      order.push('first-start');
      await firstGate;
      order.push('first-end');
      return 1;
    });

    const second = queue.enqueue('second', async () => {
      order.push('second-start');
      order.push('second-end');
      return 2;
    });

    await Promise.resolve();
    expect(order).toEqual(['first-start']);

    releaseFirst();

    await expect(first).resolves.toBe(1);
    await expect(second).resolves.toBe(2);
    expect(order).toEqual([
      'first-start',
      'first-end',
      'second-start',
      'second-end',
    ]);
  });

  test('cancelPending prevents queued work from starting', async () => {
    const queue = new SerialTaskQueue();

    let releaseFirst!: () => void;
    const firstGate = new Promise<void>(resolve => {
      releaseFirst = resolve;
    });

    const first = queue.enqueue('first', async () => {
      await firstGate;
      return 'done';
    });

    const second = queue.enqueue('second', async () => 'should-not-run');

    await Promise.resolve();
    queue.cancelPending();
    releaseFirst();

    await expect(first).resolves.toBe('done');
    await expect(second).rejects.toThrow('second cancelled.');
  });
});

test('routine queue admission can observe ordinary work before RF submission', async () => {
  const queue = new SerialTaskQueue();
  expect(queue.isIdle()).toBe(true);
  let release!: () => void;
  const readiness = new Promise<void>(resolve => {release = resolve;});
  const transmitted: string[] = [];
  const routine = queue.enqueue('routine position', async () => {
    await readiness;
    if (queue.hasWaitingWork()) return 'deferred';
    transmitted.push('position');
    return 'sent';
  });
  expect(queue.isIdle()).toBe(false);
  const ordinary = queue.enqueue('ordinary message', async () => {transmitted.push('ordinary');});
  expect(queue.hasWaitingWork()).toBe(true);
  release();
  await expect(routine).resolves.toBe('deferred');
  await ordinary;
  expect(transmitted).toEqual(['ordinary']);
  expect(queue.isIdle()).toBe(true);
});
