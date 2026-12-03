import {Buffer} from 'buffer';
import {NativeMeshCoreSession} from '../src/meshcore/NativeMeshCoreSession';
import type {MeshCoreFrameTransport} from '../src/meshcore/MeshCoreFrameTransport';

const prefix = '010203040506';
const gps = [0x8b, 0, 1, 2, 3, 4, 5, 6, 1, 0x88, 0, 0, 1, 0, 0, 2, 0, 0, 0];
function harness(version = 14) {
  let handlers: Parameters<MeshCoreFrameTransport['start']>[0] | null = null;
  const writes: number[][] = [];
  const onFrame = jest.fn();
  const emit = (bytes: number[]) => {handlers?.onFrame(bytes);};
  const transport: MeshCoreFrameTransport = {
    id: 'node-gps-test',
    start: async next => {handlers = next;},
    stop: async () => undefined,
    ensureReady: async () => 185,
    writeBase64: async encoded => {
      const bytes = [...Buffer.from(encoded, 'base64')];
      writes.push(bytes);
      if (bytes[0] === 1) {
        const self = new Array<number>(60).fill(0); self[0] = 5;
        for (let i = 0; i < 32; i++) self[i + 4] = i + 1;
        self[56] = 8; self[57] = 5; emit(self);
      } else if (bytes[0] === 0x16) {
        const info = new Array<number>(82).fill(0);
        info[0] = 0x0d; info[1] = version; info[2] = 32; info[3] = 8; emit(info);
      } else if (bytes[0] === 0x0a) emit([0x0a]);
      else if (bytes[0] === 0x14) emit([0x0c, 0, 0, 0, 0, 0, 0]);
    },
  };
  const session = new NativeMeshCoreSession(transport, {onFrame});
  return {session, writes, onFrame, emit};
}
async function untilWritten(writes: number[][], code: number) {
  for (let i = 0; i < 30 && !writes.some(w => w[0] === code); i++) await Promise.resolve();
  expect(writes.some(w => w[0] === code)).toBe(true);
}

test('native serialized local probe ignores remote telemetry and never logs raw GPS payload', async () => {
  const {session, writes, onFrame, emit} = harness();
  await session.start();
  try {
    const result = session.readNodeGpsDiagnostic('self-telemetry', prefix, () => true);
    await untilWritten(writes, 0x27);
    expect(writes.find(w => w[0] === 0x27)).toEqual([0x27, 0, 0, 0]);
    emit([0x8b, 0, 9, 9, 9, 9, 9, 9, ...gps.slice(8)]);
    emit(gps);
    await expect(result).resolves.toEqual(gps);
    expect(onFrame.mock.calls.some(([f]) => f.packetType === 0x8b)).toBe(false);
  } finally {await session.stop();}
});
test('old firmware refuses CLI without a write', async () => {
  const {session, writes} = harness(3);
  await session.start();
  try {
    await expect(session.readNodeGpsDiagnostic('gps-diag', prefix, () => true)).rejects.toThrow(/unsupported/);
    expect(writes.some(w => w[0] === 0x42)).toBe(false);
  } finally {await session.stop();}
});
test('disconnect rejects outstanding diagnostic; late frames cannot leak or satisfy a retry', async () => {
  const {session, writes, emit, onFrame} = harness();
  await session.start();
  const result = session.readNodeGpsDiagnostic('self-telemetry', prefix, () => true);
  const rejected = expect(result).rejects.toThrow();
  await untilWritten(writes, 0x27);
  await session.stop();
  await rejected;
  emit(gps);
  expect(onFrame.mock.calls.some(([f]) => f.packetType === 0x8b)).toBe(false);
  await expect(session.readNodeGpsDiagnostic('self-telemetry', prefix, () => true)).rejects.toThrow();
  expect(writes.filter(w => w[0] === 0x27)).toHaveLength(1);
});
test('guard change while in flight suppresses result; no automatic retry', async () => {
  const {session, writes, emit} = harness();
  await session.start();
  try {
    let current = true;
    const result = session.readNodeGpsDiagnostic('self-telemetry', prefix, () => current);
    const rejected = expect(result).rejects.toThrow(/session changed/);
    await untilWritten(writes, 0x27);
    current = false; emit(gps);
    await rejected;
    await expect(session.readNodeGpsDiagnostic('self-telemetry', prefix, () => true)).rejects.toThrow();
    expect(writes.filter(w => w[0] === 0x27)).toHaveLength(1);
  } finally {await session.stop();}
});

test('timed-out GPS request is quarantined, late duplicate frame is not logged or retried', async () => {
  const {session, writes, emit, onFrame} = harness();
  await session.start();
  try {
    const result = session.readNodeGpsDiagnostic('self-telemetry', prefix, () => true);
    const rejected = expect(result).rejects.toThrow(/timed out/);
    await untilWritten(writes, 0x27);
    await rejected;
    emit(gps); emit(gps);
    await expect(session.readNodeGpsDiagnostic('self-telemetry', prefix, () => true)).rejects.toThrow();
    expect(writes.filter(w => w[0] === 0x27)).toHaveLength(1);
    expect(onFrame.mock.calls.some(([f]) => f.packetType === 0x8b)).toBe(false);
  } finally {await session.stop();}
}, 7000);
test('busy ordinary command prevents diagnostic admission', async () => {
  const {session, writes, emit} = harness();
  await session.start();
  try {
    const pending = session.getDeviceTime();
    const result = expect(pending).resolves.toBe(1);
    await untilWritten(writes, 0x05);
    await expect(session.readNodeGpsDiagnostic('self-telemetry', prefix, () => true)).rejects.toThrow(/deferred/);
    expect(writes.some(w => w[0] === 0x27)).toBe(false);
    emit([0x09, 1, 0, 0, 0]);
    await result;
  } finally {await session.stop();}
});
