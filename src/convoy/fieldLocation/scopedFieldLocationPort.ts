import {appRadioConnectionService} from '../../radio/AppRadioConnectionService';
import {meshCoreInboundInbox} from '../../meshcore/meshcoreInboundInbox';
import {chatPreferenceStore} from '../../radio/chatManagement/chatPreferences';
import type {ChannelFieldRadioPort} from './ChannelFieldLocationSession';
import {createExistingMeshCoreChannelPort} from './existingPorts';
import {matchesConfirmedFieldObservation, type FieldLocationScope} from './fieldLocationScope';
import {decodeUnverifiedChannelPosition, CHANNEL_FIELD_MAX_FIX_AGE_MS, CHANNEL_FIELD_MAX_FUTURE_MS} from './channelFieldWire';

/**
 * Adapter for an explicit foreground consent lifetime. No background service,
 * new BLE owner or trusted roster. Caller MUST invalidate consent synchronously
 * on stop/unmount/background and explicitly confirm a privately shared key.
 * Operational Convoy supplies the consent and microphone-idle guards.
 */
export function createScopedFieldLocationPort(scope: FieldLocationScope,
  consentAtMs: number, consentCurrent: () => boolean,
  ordinaryMessagingIdle: () => boolean, gpsUsable: () => boolean = () => false): ChannelFieldRadioPort {
  const captured = {...scope, config: {...scope.config}};
  const base = createExistingMeshCoreChannelPort();
  const current = () => consentCurrent() && appRadioConnectionService.isFieldLocationScopeCurrent(captured);
  const privateSlot = (index: number) => index === captured.config.slot && current() && base.isPrivateChannel(index);
  const idle = () => ordinaryMessagingIdle() && meshCoreInboundInbox.pendingCount() === 0;
  const requireCatalogue = async () => {
    const entry = (await chatPreferenceStore.load())[captured.config.id];
    const config = entry?.configuration;
    if (!current() || !entry || entry.retired !== false || entry.incarnation !== captured.incarnation ||
        !config?.privateChannel || config.id !== captured.config.id ||
        config.radio !== captured.config.radio || config.slot !== captured.config.slot ||
        config.name !== captured.config.name) throw new Error('Field location scope changed.');
  };
  return {
    ...base,
    isConnected: current,
    isPrivateChannel: privateSlot,
    subscribeMessages: listener => meshCoreInboundInbox.subscribeConfirmed(envelope => {
      if (current() && matchesConfirmedFieldObservation(captured, envelope, consentAtMs)) listener(envelope);
    }),
    sendChannelMessage: async (index, text) => {
      const packet = decodeUnverifiedChannelPosition(text);
      const fresh = () => !!packet && gpsUsable() &&
        Date.now() - packet.issuedAtMs <= CHANNEL_FIELD_MAX_FIX_AGE_MS &&
        packet.issuedAtMs - Date.now() <= CHANNEL_FIELD_MAX_FUTURE_MS;
      if (!fresh() || !privateSlot(index) || !idle() || appRadioConnectionService.getSnapshot().isWriting) {
        throw new Error('Routine position deferred: radio or messaging busy.');
      }
      await requireCatalogue();
      if (!fresh() || !privateSlot(index) || !idle() || appRadioConnectionService.getSnapshot().isWriting) {
        throw new Error('Routine position deferred: radio or messaging busy.');
      }
      // Canonical radio command queue rejects routine work when busy, and
      // rechecks the guard after readiness before writing the RF command.
      await appRadioConnectionService.sendRoutineFieldLocation(captured, text, () => current() && idle() && fresh());
    },
  };
}
