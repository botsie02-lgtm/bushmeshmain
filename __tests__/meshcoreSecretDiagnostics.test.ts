import {Buffer} from 'buffer';

import {
  redactMeshCoreDiagnosticBytes,
  redactMeshCoreParsedLines,
} from '../src/meshcore/meshcoreDiagnostics';
import {parseMeshCoreDeviceInfo, withoutDevicePin} from '../src/meshcore/meshcoreDeviceInfo';
import {parseMeshCorePacketFields} from '../src/meshcore/meshcoreParsers';
import {sanitizeNativeMeshCoreResponseForDiagnostics} from '../src/meshcore/NativeMeshCoreSessionCoordinator';

function channelInfo(secret: number[]): number[] {
  const name = Array.from(Buffer.from('Private Convoy', 'utf8'));
  return [
    0x12,
    1,
    ...name,
    ...new Array(32 - name.length).fill(0),
    ...secret,
  ];
}

describe('MeshCore channel secret diagnostics', () => {
  it('zeros all 16 channel-secret bytes before ordinary raw-frame logging', () => {
    const secret = Array.from({length: 16}, (_, index) => 0xa0 + index);
    const redacted = redactMeshCoreDiagnosticBytes(channelInfo(secret));
    expect(redacted.slice(34, 50)).toEqual(new Array(16).fill(0));
    expect(redacted).not.toEqual(channelInfo(secret));
  });

  it('replaces parsed secret text with a redacted marker', () => {
    expect(
      redactMeshCoreParsedLines(0x12, [
        'Channel Index: 1',
        'Channel Name: Private Convoy',
        `Secret: ${'A5'.repeat(16)}`,
      ]),
    ).toEqual([
      'Channel Index: 1',
      'Channel Name: Private Convoy',
      'Secret: Configured (redacted)',
    ]);
  });

  it('never retains a raw channel secret in Android-native coordinator state or observer frames', () => {
    const secret = Array.from({length: 16}, (_, index) => 0xb0 + index);
    const originalBytes = channelInfo(secret);
    const sanitized = sanitizeNativeMeshCoreResponseForDiagnostics({
      packetType: 0x12,
      label: 'PACKET_CHANNEL_INFO',
      bytes: originalBytes,
      parsed: null,
      selfInfo: null,
      deviceInfo: null,
      channelData: null,
      receivedDatagram: null,
    });

    expect(sanitized.bytes.slice(34, 50)).toEqual(new Array(16).fill(0));
    expect(originalBytes.slice(34, 50)).toEqual(secret);
  });
});

test('device diagnostics retain capacity and PIN status without exposing the pairing code', () => {
  const bytes = [0x0d, 13, 32, 40, 0x40, 0xe2, 1, 0, ...new Array(74).fill(0)];
  const deviceInfo = parseMeshCoreDeviceInfo(bytes);
  const parsed = parseMeshCorePacketFields(bytes);
  expect(deviceInfo?.blePin).toBe(123456);
  expect(parsed?.lines).toContain('BLE PIN: [redacted]');
  const sanitized = sanitizeNativeMeshCoreResponseForDiagnostics({
    packetType: 0x0d, label: 'DEVICE_INFO', bytes, parsed, deviceInfo,
    selfInfo: null, channelData: null, receivedDatagram: null,
  });
  expect(sanitized.bytes.slice(4, 8)).toEqual([0, 0, 0, 0]);
  expect(sanitized.deviceInfo).toMatchObject({blePin: null, blePinConfigured: true, maxChannels: 40});
  expect(withoutDevicePin(sanitized.deviceInfo)).toEqual(sanitized.deviceInfo);
  expect(JSON.stringify(sanitized)).not.toContain('123456');
  expect(bytes.slice(4, 8)).toEqual([0x40, 0xe2, 1, 0]);
  expect(redactMeshCoreDiagnosticBytes(bytes.slice(0, 6)).slice(4)).toEqual([0, 0]);
  expect(redactMeshCoreParsedLines(0x0d, ['BLE PIN: 123456'])).toEqual(['BLE PIN: [redacted]']);
});
