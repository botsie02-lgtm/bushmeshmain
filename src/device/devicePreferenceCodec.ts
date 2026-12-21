import {RadioProfileWithTx, validateProposedProfile} from './regionProfiles';
import {validChannelIndex} from '../meshcore/meshcoreChannelLimits';
import type {FieldVehicleColor} from '../convoy/fieldLocation/channelFieldWire';

export type PreviousVerifiedProfile = {
  nodeIdentityRef: string;
  profile: RadioProfileWithTx;
  verifiedAt: string;
};

/** Non-secret, durable identity of an explicitly selected radio configuration. */
export type ConvoyMicrophoneBinding = {radioId: string; configurationId: string; incarnation: number; channelIndex: string; channelName: string};
export type ConvoyPreferences = {microphone: ConvoyMicrophoneBinding | null; mapId: string | null; orientation: 'north-up' | 'heading-up'; messageOverlayDurationMs?: 4000 | 8000 | 15000};
export const DEFAULT_CONVOY_PREFERENCES: ConvoyPreferences = {microphone: null, mapId: null, orientation: 'north-up'};

/** Same exact non-secret configuration binding; independent of microphone choice. */
export type TravelGroupBinding = ConvoyMicrophoneBinding;
export type LocalVehicleProfile = {name: string; vehicle: string; callsign: string; trackingColor?: FieldVehicleColor};
export const DEFAULT_LOCAL_VEHICLE: LocalVehicleProfile = {name: '', vehicle: '', callsign: ''};

export function decodeTravelGroupBinding(value: unknown): TravelGroupBinding | null {
  const m = value as TravelGroupBinding | null | undefined;
  return m && typeof m.radioId === 'string' && m.radioId.length > 0 && m.radioId.length <= 256 &&
    typeof m.configurationId === 'string' && /^[a-f0-9]{64}$/.test(m.configurationId) &&
    Number.isSafeInteger(m.incarnation) && m.incarnation > 0 &&
    validChannelIndex(m.channelIndex) &&
    typeof m.channelName === 'string' && m.channelName.trim() && m.channelName.length <= 80
    ? {radioId: m.radioId, configurationId: m.configurationId, incarnation: m.incarnation, channelIndex: m.channelIndex, channelName: m.channelName} : null;
}

export function decodeLocalVehicleProfile(value: unknown): LocalVehicleProfile {
  const v = value && typeof value === 'object' ? value as Partial<LocalVehicleProfile> : {};
  const clean = (input: unknown): string => typeof input === 'string' &&
    input.length <= 80 && !/[\x00-\x1f\x7f]/.test(input) ? input.trim() : '';
  const trackingColor = v.trackingColor;
  return {name: clean(v.name), vehicle: clean(v.vehicle), callsign: clean(v.callsign),
    ...(trackingColor && (['lime', 'blue', 'orange', 'purple', 'teal', 'grey'] as const).includes(trackingColor) ? {trackingColor} : {})};
}

export function decodeConvoyPreferences(value: unknown): ConvoyPreferences {
  const v = value && typeof value === 'object' ? value as Partial<ConvoyPreferences> : {};
  const microphone = decodeTravelGroupBinding(v.microphone);
  return {microphone, mapId: typeof v.mapId === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{2,127}$/.test(v.mapId) ? v.mapId : null,
    orientation: v.orientation === 'heading-up' ? 'heading-up' : 'north-up',
    ...(v.messageOverlayDurationMs === 4000 || v.messageOverlayDurationMs === 8000 || v.messageOverlayDurationMs === 15000
      ? {messageOverlayDurationMs: v.messageOverlayDurationMs} : {})};
}

export type DevicePreferences = {
  version: 1;
  selectedPresetId: string | null;
  distanceUnit: 'metric' | 'imperial';
  previousVerified: PreviousVerifiedProfile | null;
  convoy?: ConvoyPreferences;
  travelGroup?: TravelGroupBinding | null;
  localVehicle?: LocalVehicleProfile;
};

export const DEFAULT_DEVICE_PREFERENCES: DevicePreferences = {
  version: 1,
  selectedPresetId: null,
  distanceUnit: 'metric',
  previousVerified: null,
};

function maybeVerified(value: unknown): PreviousVerifiedProfile | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (typeof v.nodeIdentityRef !== 'string' ||
      !/^[0-9A-F]{12}$/.test(v.nodeIdentityRef) ||
      typeof v.verifiedAt !== 'string' ||
      !Number.isFinite(Date.parse(v.verifiedAt)) ||
      !v.profile || typeof v.profile !== 'object') return null;
  const p = v.profile as RadioProfileWithTx;
  try {
    // Structural/physical validation with no invented device capability limit.
    return {
      nodeIdentityRef: v.nodeIdentityRef,
      profile: validateProposedProfile(p, null),
      verifiedAt: v.verifiedAt,
    };
  } catch {
    return null;
  }
}

/** Whitelist-only serialization. Never accepts PSKs, key material or extra fields. */
export function encodeDevicePreferences(value: DevicePreferences): string {
  const safe = {
    version: 1,
    selectedPresetId: value.selectedPresetId !== null &&
      /^[a-z0-9-]{1,100}$/.test(value.selectedPresetId)
        ? value.selectedPresetId : null,
    distanceUnit: value.distanceUnit === 'imperial' ? 'imperial' : 'metric',
    previousVerified: maybeVerified(value.previousVerified),
    ...(value.travelGroup !== undefined ? {travelGroup: decodeTravelGroupBinding(value.travelGroup)} : {}),
    ...(value.localVehicle !== undefined ? {localVehicle: decodeLocalVehicleProfile(value.localVehicle)} : {}),
    ...(value.convoy !== undefined ? {convoy: decodeConvoyPreferences(value.convoy)} : {}),
  };
  return JSON.stringify(safe);
}

export function decodeDevicePreferences(serialized: string): DevicePreferences {
  const parsed: unknown = JSON.parse(serialized);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Invalid device settings snapshot.');
  }
  const record = parsed as Record<string, unknown>;
  if (record.version !== 1) {
    throw new Error('Unsupported device settings snapshot version.');
  }
  return {
    version: 1,
    selectedPresetId: typeof record.selectedPresetId === 'string' &&
      /^[a-z0-9-]{1,100}$/.test(record.selectedPresetId)
      ? record.selectedPresetId : null,
    distanceUnit: record.distanceUnit === 'imperial' ? 'imperial' : 'metric',
    previousVerified: maybeVerified(record.previousVerified),
    ...(record.travelGroup !== undefined ? {travelGroup: decodeTravelGroupBinding(record.travelGroup)} : {}),
    ...(record.localVehicle !== undefined ? {localVehicle: decodeLocalVehicleProfile(record.localVehicle)} : {}),
    ...(record.convoy !== undefined ? {convoy: decodeConvoyPreferences(record.convoy)} : {}),
  };
}
