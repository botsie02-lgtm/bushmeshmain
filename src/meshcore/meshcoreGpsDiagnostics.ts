import {Buffer} from 'buffer';
// Wire encoding independently checked against ElectronicCats/CayenneLPP tag 1.6.1, src/CayenneLPP.h and .cpp.
import type {PositionObservationV2} from '../location/positionSourceContracts';

export type NodeGpsProbe = 'settings' | 'self-telemetry' | 'gps-diag';
export const GPS_DIAGNOSTIC_RESPONSE_TYPES = [0x15, 0x8b, 0x1d] as const;

// Pinned MeshCore MyMesh.cpp: exact four-byte self request; never append a key.
// Only the fixed read-only "gps diag" string is available; no generic CLI.
export function nodeGpsCommand(probe: NodeGpsProbe): {bytes: number[]; response: number} {
  switch (probe) {
    case 'settings': return {bytes: [0x28], response: 0x15};
    case 'self-telemetry': return {bytes: [0x27, 0, 0, 0], response: 0x8b};
    case 'gps-diag': return {bytes: [0x42, 0x67, 0x70, 0x73, 0x20, 0x64, 0x69, 0x61, 0x67], response: 0x1d};
    default: throw new Error('Unknown GPS diagnostic probe.');
  }
}

export function matchesLocalGpsReply(bytes: number[], expected: number, prefix: string): boolean {
  if (bytes[0] !== expected || bytes.length > 255 || bytes.length < 1 ||
      bytes.some(v => !Number.isInteger(v) || v < 0 || v > 255)) return false;
  if (expected !== 0x8b) return true;
  return bytes.length >= 8 && bytes[1] === 0 && /^[0-9a-f]{12}$/i.test(prefix) &&
    Buffer.from(bytes.slice(2, 8)).toString('hex').toLowerCase() === prefix.toLowerCase();
}

function ascii(bytes: number[], type: number, max: number): string {
  if (bytes[0] !== type || bytes.length > max || bytes.slice(1).some(v => v < 32 || v > 126)) {
    throw new Error('Malformed GPS diagnostic response.');
  }
  return Buffer.from(bytes.slice(1)).toString('ascii');
}

export function parseGpsSettings(bytes: number[]): boolean | null {
  const values = ascii(bytes, 0x15, 160).split(',').filter(v => v.startsWith('gps:'));
  if (values.length > 1) throw new Error('Duplicate GPS setting.');
  if (!values.length) return null;
  if (values[0] === 'gps:1') return true;
  if (values[0] === 'gps:0') return false;
  throw new Error('Invalid GPS setting.');
}

export type GpsDiag = {
  requested: boolean | null; enabled: boolean | null; fixValid: boolean | null;
  fixAgeMs: number | null; satellites: number | null; uartAgeMs: number | null;
  nmeaAgeMs: number | null; uartBytes: number | null; checksumOk: number | null;
  checksumBad: number | null; beginCount: number | null; stopCount: number | null;
};

export function parseGpsDiag(bytes: number[]): GpsDiag {
  const line = ascii(bytes, 0x1d, 161);
  const tokens = new Map<string, string>();
  for (const token of line.trim().split(/ +/)) {
    const pair = /^(req|en|fix|fa|sat|ua|na|ub|ok|bad|bc|sc):(never|\d{1,10})$/.exec(token);
    if (!pair || tokens.has(pair[1])) throw new Error('Unrecognized GPS diagnostics.');
    tokens.set(pair[1], pair[2]);
  }
  const number = (key: string): number | null => {
    const v = tokens.get(key);
    if (v === undefined || v === 'never') return null;
    const n = Number(v);
    if (!Number.isSafeInteger(n) || n > 0xffffffff) throw new Error('Invalid GPS diagnostic number.');
    return n;
  };
  const bool = (key: string): boolean | null => {
    const n = number(key);
    if (n === null) return null;
    if (n !== 0 && n !== 1) throw new Error('Invalid GPS diagnostic flag.');
    return n === 1;
  };
  if (!tokens.has('en') || !tokens.has('fix')) throw new Error('Missing GPS diagnostic status.');
  return {requested: bool('req'), enabled: bool('en'), fixValid: bool('fix'),
    fixAgeMs: number('fa'), satellites: number('sat'), uartAgeMs: number('ua'),
    nmeaAgeMs: number('na'), uartBytes: number('ub'), checksumOk: number('ok'),
    checksumBad: number('bad'), beginCount: number('bc'), stopCount: number('sc')};
}

export type CachedGpsCoordinates = {latitude: number; longitude: number; altitudeMeters: number};

// CayenneLPP 1.6.1 GPS type 0x88: signed 24-bit lat/lon / 10000, altitude / 100.
// Strictly walk supported field lengths; never scan arbitrary bytes for a GPS marker.
// Unknown sensor encodings fail closed rather than guessing record boundaries.
export function parseSelfGpsTelemetry(bytes: number[], prefix: string): CachedGpsCoordinates | null {
  if (!matchesLocalGpsReply(bytes, 0x8b, prefix)) throw new Error('Invalid self telemetry.');
  const sizes: Record<number, number> = {0x67: 2, 0x74: 2, 0x88: 9, 0x68: 1,
    0x73: 2, 0x65: 2, 0x02: 2, 0x03: 2, 0x00: 1, 0x01: 1, 0x71: 6, 0x86: 6};
  const signed24 = (i: number) => {
    const n = bytes[i] * 65536 + bytes[i + 1] * 256 + bytes[i + 2];
    return n >= 0x800000 ? n - 0x1000000 : n;
  };
  let gps: CachedGpsCoordinates | null = null;
  for (let i = 8; i < bytes.length;) {
    const channel = bytes[i++], type = bytes[i++], size = sizes[type];
    if (!size || i + size > bytes.length) throw new Error('Unsupported or truncated telemetry field.');
    if (channel === 1 && type === 0x88) {
      if (gps) throw new Error('Duplicate self GPS telemetry.');
      gps = {latitude: signed24(i) / 10000, longitude: signed24(i + 3) / 10000,
        altitudeMeters: signed24(i + 6) / 100};
      if (Math.abs(gps.latitude) > 90 || Math.abs(gps.longitude) > 180) throw new Error('Invalid GPS coordinates.');
    }
    i += size;
  }
  return gps;
}

/** Separate diag status never proves the cached coordinate's acquisition time. */
export function cachedNodeObservation(gps: CachedGpsCoordinates, generation: number,
  wall: number, monotonic: number): PositionObservationV2 {
  return {version: 2, source: 'meshcore-node-telemetry', evidence: 'node-cached-telemetry',
    sourceInstanceId: 'connected-node', sessionGeneration: generation, fixSequence: null,
    latitude: gps.latitude, longitude: gps.longitude, altitudeMeters: gps.altitudeMeters,
    acquiredAtMs: null, receivedAtMs: wall, receivedMonotonicMs: monotonic,
    fixAgeUpperBoundMs: null, validity: 'unknown', freshness: 'unknown',
    accuracyMeters: null, speedKmh: null, headingDegrees: null, satelliteCount: null, hdop: null};
}
