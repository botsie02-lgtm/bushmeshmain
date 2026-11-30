import type {ConvoyMicrophoneBinding} from '../device/devicePreferenceCodec';
import type {ChatConfiguration, ChatPreferenceSnapshot} from '../radio/chatManagement/chatPreferences';
import {ChatOperationError} from '../radio/chatManagement/chatInvitations';
import {classifyChannelSubmissionFailure} from '../meshcore/channelSendDiagnostics';
import {equalScope, validateCarrierText, type RadioConversationScope} from '../screens/radioMessenger/messengerModel';
import type {BushMeshChannelMessage, BushMeshDurableChannelMessageInput} from '../state/BushMeshContext';

export function bindingFor(chat: ChatConfiguration, preferences: ChatPreferenceSnapshot): ConvoyMicrophoneBinding | null {
  const saved = preferences[chat.id];
  const c = saved?.configuration;
  if (!c || saved.retired || !Number.isSafeInteger(saved.incarnation) || saved.incarnation! < 1 ||
      c.id !== chat.id || c.radio !== chat.radio || c.slot !== chat.slot || c.name !== chat.name) return null;
  return {radioId: chat.radio, configurationId: chat.id, incarnation: saved.incarnation!,
    channelIndex: String(chat.slot), channelName: chat.name};
}

export function bindingScope(binding: ConvoyMicrophoneBinding): RadioConversationScope {
  return {radioId: binding.radioId, channelGeneration: 'config:' + binding.incarnation + ':' + binding.configurationId,
    channelIndex: binding.channelIndex, channelName: binding.channelName};
}

export function bindingMatches(binding: ConvoyMicrophoneBinding | null | undefined, other: ConvoyMicrophoneBinding | null | undefined): boolean {
  return !!binding && !!other && equalScope(bindingScope(binding), bindingScope(other));
}

export function resolveMicrophoneChat(binding: ConvoyMicrophoneBinding | null, chats: readonly ChatConfiguration[],
  preferences: ChatPreferenceSnapshot): ChatConfiguration | null {
  return binding ? chats.find(chat => bindingMatches(binding, bindingFor(chat, preferences))) ?? null : null;
}

export function unresolvedVoiceSubmission(messages: readonly BushMeshChannelMessage[], scope: RadioConversationScope): boolean {
  // Uncertain outcomes must be reviewed; never automatically retry RF.
  return messages.some(message => message.direction === 'sent' && equalScope(scope, message.conversation) &&
    (message.status === 'pending' || (message.status === 'failed' && !message.submissionNotAttempted &&
      message.submissionFailure?.reason !== 'firmware-error')));
}

type VoiceSubmissionPort = {
  sendVerifiedChat: (chat: ChatConfiguration, text: string, beforeSubmit: () => Promise<void>, finalGuard: () => boolean) => Promise<void>;
  loadPreferences: () => Promise<ChatPreferenceSnapshot>;
  addDurableChannelMessage: (message: BushMeshDurableChannelMessageInput) => Promise<boolean>;
  finishDurableSubmission: (id: string, outcome: {status: 'accepted' | 'failed'; submissionFailure?: ReturnType<typeof classifyChannelSubmissionFailure>; submissionNotAttempted?: boolean}) => Promise<void>;
};

/** Same guarded carrier command and encrypted journal as Radio. No draft mutation,
 * no raw channel send, no retry and no peer-delivery claim. */
export async function submitConvoyVoice(port: VoiceSubmissionPort, binding: ConvoyMicrophoneBinding,
  chat: ChatConfiguration, text: string, id: string, current: () => boolean): Promise<string> {
  const validation = validateCarrierText(text);
  if (!validation.valid) return (validation.issue ?? 'Invalid message.') + ' Nothing sent.';
  const scope = bindingScope(binding);
  const verify = async () => {
    if (!current() || !bindingMatches(binding, bindingFor(chat, await port.loadPreferences())) || !current()) {
      throw new ChatOperationError('stale', 'Convoy microphone destination changed.');
    }
  };
  let journalled = false;
  try {
    await verify();
    await port.sendVerifiedChat(chat, validation.text, async () => {
      await verify();
      journalled = await port.addDurableChannelMessage({id, createdAt: new Date().toISOString(),
        channelIndex: scope.channelIndex, channelName: scope.channelName, text: validation.text,
        direction: 'sent', status: 'pending', conversation: {...scope, version: 1, provenance: 'local-submission'}});
      if (!journalled) throw new ChatOperationError('stale', 'Submission journal not committed.');
      await verify();
    }, current);
  } catch (error) {
    if (error instanceof ChatOperationError && error.code === 'stale') {
      if (journalled) {
        try {await port.finishDurableSubmission(id, {status: 'failed', submissionNotAttempted: true});}
        catch {return 'Nothing submitted; history outcome unresolved. Review Radio before retrying.';}
      }
      return 'Nothing sent. Destination, radio or local storage changed.';
    }
    if (!journalled) return 'Nothing sent. Verified submission was not prepared.';
    const failure = classifyChannelSubmissionFailure(error);
    try {await port.finishDurableSubmission(id, {status: 'failed', submissionFailure: failure});}
    catch {return 'Radio outcome uncertain; history could not be saved. Do not resend.';}
    return failure.reason === 'firmware-error' ? 'Radio rejected the message.' : 'Radio acceptance uncertain. Do not resend automatically.';
  }
  try {await port.finishDurableSubmission(id, {status: 'accepted'});}
  catch {return 'Radio accepted; history save failed. Do not resend.';}
  return 'Radio accepted · peer delivery not confirmed.';
}
