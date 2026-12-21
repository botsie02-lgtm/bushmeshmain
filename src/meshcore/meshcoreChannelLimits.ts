import {Buffer} from 'buffer';

/** Stored slots use one byte. Live operations also check the connected radio's
 * advertised capacity in validateMeshCoreChannelIndex. */
export function isChannelSlot(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 255;
}

export function validChannelIndex(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 3) return false;
  const slot = Number(value);
  return isChannelSlot(slot) && String(slot) === value;
}

export const MESHCORE_CHANNEL_TEXT_MAX_BYTES = 133;

export function validateCarrierText(value: string): {
  text: string; bytes: number; valid: boolean; issue: string | null;
} {
  const text = value.trim();
  const bytes = Buffer.byteLength(text, 'utf8');
  return !text ? {
    text, bytes, valid: false, issue: 'Enter a message first.',
  } : bytes > MESHCORE_CHANNEL_TEXT_MAX_BYTES ? {
    text, bytes, valid: false,
    issue: 'Message exceeds the ' + MESHCORE_CHANNEL_TEXT_MAX_BYTES + ' UTF-8 byte limit (' + bytes + ' bytes).',
  } : {
    text, bytes, valid: true, issue: null,
  };
}
