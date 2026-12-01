import {Buffer} from 'buffer';

/**
 * DISTINCT from Protocol v1 and Security v1. Channel text is never a verified
 * sender identity, an authorized convoy position, or a delivery receipt.
 */
export const CHANNEL_FIELD_PREFIX = 'BMFL1';
export const CHANNEL_FIELD_MAX_UTF8_BYTES = 110;
export const CHANNEL_FIELD_MAX_FIX_AGE_MS = 30_000;
export const CHANNEL_FIELD_MAX_MESSAGE_AGE_MS = 90_000;
export const CHANNEL_FIELD_MAX_FUTURE_MS = 5_000;

export const FIELD_VEHICLE_COLORS = ['lime', 'blue', 'orange', 'purple', 'teal', 'grey'] as const;
export type FieldVehicleColor = typeof FIELD_VEHICLE_COLORS[number];
export type FieldVehicleDetails = {color: FieldVehicleColor; accuracyMeters: number | null; speedKmh: number | null; headingDegrees: number | null};

export type UnverifiedChannelPositionWire = {
  details?: FieldVehicleDetails;
  /** Sender-chosen, per-manual-session nonce, NOT an authentication identity. */
  session: string;
  sequence: number;
  issuedAtMs: number;
  latitude: number;
  longitude: number;
  /** Sender-claimed label; always displayed as UNVERIFIED. */
  claimedLabel: string;
};

const TOKEN = /^[a-f0-9]{24}$/;
const LABEL = /^[A-Za-z0-9_-]{1,12}$/;
const POSITIVE_DECIMAL = /^(0|[1-9][0-9]*)$/;
const SIGNED_DECIMAL = /^-?(0|[1-9][0-9]*)$/;
const MAX_U32 = 0xffffffff;

function whole(value: number, minimum: number, maximum: number): boolean {
  return Number.isSafeInteger(value) && value >= minimum && value <= maximum;
}

export function channelFieldSessionToken(bytes: Uint8Array): string {
  if (bytes.length !== 12) {
    throw new Error('Field-test session requires 12 secure random bytes.');
  }
  return Array.from(bytes).map(byte => byte.toString(16).padStart(2, '0')).join('');
}

export function encodeUnverifiedChannelPosition(value: UnverifiedChannelPositionWire): string {
  if (!TOKEN.test(value.session) ||
      !whole(value.sequence, 1, MAX_U32) ||
      !whole(value.issuedAtMs, 1, 9_999_999_999_999) ||
      !Number.isFinite(value.latitude) || !Number.isFinite(value.longitude) ||
      value.latitude < -90 || value.latitude > 90 ||
      value.longitude < -180 || value.longitude > 180 ||
      !LABEL.test(value.claimedLabel)) {
    throw new Error('Invalid unverified field position.');
  }
  const details = value.details;
  const optional = (v: number | null, max: number) => v === null ? '-' :
    Number.isFinite(v) && v >= 0 && v <= max ? String(Math.round(v)) : '-';
  const colorIndex = details ? FIELD_VEHICLE_COLORS.indexOf(details.color) : -1;
  if (details && colorIndex < 0) throw new Error('Invalid vehicle color.');
  const text = [
    details ? 'BMFL2' : CHANNEL_FIELD_PREFIX, value.session, String(value.sequence),
    String(value.issuedAtMs), String(Math.round(value.latitude * 100_000)),
    String(Math.round(value.longitude * 100_000)), value.claimedLabel,
    ...(details ? [String(colorIndex), optional(details.accuracyMeters, 100),
      optional(details.speedKmh, 400), optional(details.headingDegrees, 359)] : []),
  ].join('|');
  if (Buffer.byteLength(text, 'utf8') > CHANNEL_FIELD_MAX_UTF8_BYTES) {
    throw new Error('Field position exceeds channel text capacity.');
  }
  return text;
}

/** Strict, bounded ASCII protocol used ONLY by the opt-in field-test adapter. */
export function decodeUnverifiedChannelPosition(text: string): UnverifiedChannelPositionWire | null {
  if (typeof text !== 'string' ||
      Buffer.byteLength(text, 'utf8') > CHANNEL_FIELD_MAX_UTF8_BYTES + 34 ||
      text.length < 20) return null;
  // Firmware may prepend the unauthenticated radio label to group text.
  const prefixed = /^(?:[^:\r\n]{1,32}: )?(BMFL[12]\|.*)$/.exec(text);
  if (!prefixed) return null;
  const parts = prefixed[1].split('|');
  const extended = parts[0] === 'BMFL2';
  if (parts.length !== (extended ? 11 : 7) || (!extended && parts[0] !== CHANNEL_FIELD_PREFIX) ||
      !TOKEN.test(parts[1]) || !POSITIVE_DECIMAL.test(parts[2]) ||
      !POSITIVE_DECIMAL.test(parts[3]) || !SIGNED_DECIMAL.test(parts[4]) ||
      !SIGNED_DECIMAL.test(parts[5]) || !LABEL.test(parts[6])) return null;
  const sequence = Number(parts[2]);
  const issuedAtMs = Number(parts[3]);
  const latE5 = Number(parts[4]);
  const lonE5 = Number(parts[5]);
  if (!whole(sequence, 1, MAX_U32) ||
      !whole(issuedAtMs, 1, 9_999_999_999_999) ||
      !whole(latE5, -9_000_000, 9_000_000) ||
      !whole(lonE5, -18_000_000, 18_000_000)) return null;
  if (Buffer.byteLength(prefixed[1], 'utf8') > CHANNEL_FIELD_MAX_UTF8_BYTES) return null;
  const parseOptional = (v: string, max: number): number | null | undefined =>
    v === '-' ? null : POSITIVE_DECIMAL.test(v) && whole(Number(v), 0, max) ? Number(v) : undefined;
  let details: FieldVehicleDetails | undefined;
  if (extended) {
    const color = FIELD_VEHICLE_COLORS[Number(parts[7])];
    const accuracyMeters = parseOptional(parts[8], 100);
    const speedKmh = parseOptional(parts[9], 400);
    const headingDegrees = parseOptional(parts[10], 359);
    if (!/^[0-5]$/.test(parts[7]) || !color || accuracyMeters === undefined || speedKmh === undefined || headingDegrees === undefined) return null;
    details = {color, accuracyMeters, speedKmh, headingDegrees};
  }
  return {
    ...(details ? {details} : {}),
    session: parts[1],
    sequence,
    issuedAtMs,
    latitude: latE5 / 100_000,
    longitude: lonE5 / 100_000,
    claimedLabel: parts[6],
  };
}
