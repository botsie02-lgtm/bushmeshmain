import {equalScope, type RadioConversationScope} from '../screens/radioMessenger/messengerModel';
import type {BushMeshChannelMessage} from '../state/BushMeshContext';
import {decodeUnverifiedChannelPosition} from './fieldLocation/channelFieldWire';

export const DEFAULT_OVERLAY_DURATION_MS = 8000;
export const OVERLAY_DURATIONS_MS = [4000, 8000, 15000] as const;
export type IncomingConvoyNotice = {
  id: string; conversation: string; sender: string; text: string; receivedAtMs: number;
};

/** Presentation-only admission of newly journalled Radio messages. Local
 * conversation ownership is NOT authentication of the peer or original key.
 * Never infer membership, emergency severity or a command from message text. */
export class OperationalMessageWindow {
  private scope: RadioConversationScope | null = null;
  private since = 0;
  private seen = new Map<string, number>();
  private nextAllowed = 0;

  reset(scope: RadioConversationScope | null, now: number): void {
    this.scope = scope;
    this.since = now;
    this.seen.clear();
    this.nextAllowed = now;
  }

  consume(messages: readonly BushMeshChannelMessage[], now: number, duration: number, visible: boolean): IncomingConvoyNotice | null {
    if (!this.scope || !Number.isFinite(now)) return null;
    // A bounded replay window; admission is also limited to recent local receipts.
    for (const [key, time] of this.seen) if (now - time > 30000) this.seen.delete(key);
    let candidate: IncomingConvoyNotice | null = null;
    for (const message of messages) {
      const received = Date.parse(message.createdAt);
      if (message.direction !== 'received' || message.conversation?.provenance !== 'local-observation' ||
          !equalScope(this.scope, message.conversation) || message.channelIndex !== this.scope.channelIndex ||
          message.channelName !== this.scope.channelName || message.observation?.retentionReason ||
          !Number.isFinite(received) || received <= this.since || received > now ||
          now - received > 15000 || !message.text.trim() || decodeUnverifiedChannelPosition(message.text)) continue;
      const timestamp = message.observation?.timestamp;
      const contentKey = Number.isFinite(timestamp) ? JSON.stringify([timestamp, message.text]) : null;
      if (this.seen.has(message.id) || (contentKey !== null && this.seen.has(contentKey))) continue;
      this.seen.set(message.id, now);
      if (contentKey !== null) this.seen.set(contentKey, now);
      while (this.seen.size > 512) {
        const oldest = this.seen.keys().next().value;
        if (oldest === undefined) break;
        this.seen.delete(oldest);
      }
      if (!candidate || received >= candidate.receivedAtMs) {
        candidate = {id: message.id, conversation: this.scope.channelName,
          sender: 'Sender unverified', text: message.text, receivedAtMs: received};
      }
    }
    if (!visible || !candidate || now < this.nextAllowed) return null;
    this.nextAllowed = now + (OVERLAY_DURATIONS_MS.some(value => value === duration) ? duration : DEFAULT_OVERLAY_DURATION_MS);
    return candidate;
  }
}
