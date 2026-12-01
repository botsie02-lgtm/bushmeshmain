import {decodeTravelGroupBinding, type TravelGroupBinding} from '../device/devicePreferenceCodec';
import {bindingFor, bindingMatches} from './convoyVoiceSubmission';
import type {ChatConfiguration, ChatPreferenceSnapshot} from '../radio/chatManagement/chatPreferences';

export function travelGroupBinding(chat: ChatConfiguration, preferences: ChatPreferenceSnapshot): TravelGroupBinding | null {
  const saved = preferences[chat.id];
  return chat.privateChannel && saved?.configuration?.privateChannel
    ? decodeTravelGroupBinding(bindingFor(chat, preferences)) : null;
}

export function resolveTravelGroup(binding: TravelGroupBinding | null, radio: string | null,
  chats: readonly ChatConfiguration[], preferences: ChatPreferenceSnapshot): ChatConfiguration | null {
  if (!binding || radio !== binding.radioId) return null;
  const matches = chats.filter(chat => bindingMatches(binding, travelGroupBinding(chat, preferences)));
  return matches.length === 1 ? matches[0] : null;
}

type TravelGroupReader = {
  getChatRadio(): string | null;
  getChatSessionEpoch(): number;
  verifyChatConfiguration(chat: ChatConfiguration): Promise<unknown>;
  loadPreferences(): Promise<ChatPreferenceSnapshot>;
};

/** A private carrier observation only. Reverify at every use, never interpret
 * as authenticated roster/role or permission to publish any location. */
export async function verifyTravelGroup(port: TravelGroupReader, chat: ChatConfiguration,
  expected?: TravelGroupBinding): Promise<TravelGroupBinding | null> {
  const epoch = port.getChatSessionEpoch();
  const current = () => port.getChatRadio() === chat.radio && port.getChatSessionEpoch() === epoch;
  try {
    if (!current()) return null;
    const before = travelGroupBinding(chat, await port.loadPreferences());
    if (!before || (expected && !bindingMatches(expected, before)) || !current()) return null;
    await port.verifyChatConfiguration(chat);
    const after = travelGroupBinding(chat, await port.loadPreferences());
    return current() && bindingMatches(before, after) ? after : null;
  } catch {
    return null;
  }
}
