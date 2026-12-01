import {equalScope, type RadioConversationScope} from '../screens/radioMessenger/messengerModel';
import type {BushMeshChannelMessage} from '../state/BushMeshContext';
import {decodeUnverifiedChannelPosition} from '../convoy/fieldLocation/channelFieldWire';

/** Admission policy for the existing application speech bridges, not a TTS
 * queue, recognition owner, or safety-alert engine. No Convoy owner preserves
 * existing Radio/Drive behaviour. Each visibility, scope or capture transition
 * invalidates pending speech tickets, so suppressed messages do not replay. */
export class ConvoySpeechPolicy {
  private owner: object | null = null;
  private scope: RadioConversationScope | null = null;
  private blocked = true;
  private capture = false;
  private generation = 0;
  private ordinaryPlayback = false;
  private nextSpeechAt = 0;

  activate(owner: object) {
    this.owner = owner;
    this.scope = null;
    this.blocked = true;
    this.capture = false;
    this.nextSpeechAt = 0;
    this.generation++;
  }

  update(owner: object, scope: RadioConversationScope | null, blocked: boolean) {
    if (this.owner !== owner) return;
    const same = scope === null && this.scope === null || equalScope(scope, this.scope);
    if (same && blocked === this.blocked) return;
    this.scope = scope;
    this.blocked = blocked;
    this.generation++;
  }

  setCapture(owner: object, active: boolean) {
    if (this.owner !== owner || this.capture === active) return;
    this.capture = active;
    this.generation++;
  }

  release(owner: object) {
    if (this.owner !== owner) return;
    this.owner = null;
    this.scope = null;
    this.blocked = true;
    this.capture = false;
    this.generation++;
  }

  ticket(message: BushMeshChannelMessage): number | null {
    if (decodeUnverifiedChannelPosition(message.text)) return null;
    if (!this.owner) return this.generation;
    return !this.blocked && !this.capture && !!this.scope &&
      message.direction === 'received' && message.conversation?.provenance === 'local-observation' &&
      equalScope(this.scope, message.conversation) && message.channelIndex === this.scope.channelIndex &&
      message.channelName === this.scope.channelName && !message.observation?.retentionReason
      ? this.generation : null;
  }

  isConvoyActive(): boolean {return this.owner !== null;}

  /** No backlog of operational speech: one recent admission per eight seconds,
   * and discard receipts while another ordinary utterance owns playback. */
  admit(message: BushMeshChannelMessage, now = Date.now()): number | null {
    const ticket = this.ticket(message);
    if (ticket === null || !this.owner) return ticket;
    if (!this.isRecent(message, now) || this.ordinaryPlayback || now < this.nextSpeechAt) return null;
    this.nextSpeechAt = now + 8000;
    return ticket;
  }

  isRecent(message: BushMeshChannelMessage, now = Date.now()): boolean {
    if (!this.owner) return true;
    const received = Date.parse(message.createdAt);
    return Number.isFinite(received) && received <= now && now - received <= 15000;
  }

  permits(ticket: number, message: BushMeshChannelMessage): boolean {
    return this.ticket(message) === ticket;
  }

  /** Legacy Drive quick-action alerts are not authenticated convoy commands. */
  permitsLegacyCriticalSpeech(): boolean {
    return this.owner === null;
  }

  setOrdinaryPlayback(active: boolean) {this.ordinaryPlayback = active;}
  hasOrdinaryPlayback(): boolean {return this.ordinaryPlayback;}
}

export const convoySpeechPolicy = new ConvoySpeechPolicy();
