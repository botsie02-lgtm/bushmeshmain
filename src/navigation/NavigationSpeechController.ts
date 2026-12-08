import type {NavigationSpeechCue} from './navigationLifecycle';

type SpeechPort = {
  speakNavigationCue: (token: string, text: string) => Promise<boolean>;
  cancelNavigationCue: (token: string) => Promise<boolean>;
};

let nextToken = 0;

/** A cue is consumed once per plan generation, including when muted, busy or
 * backgrounded. No delayed retry, no broad ordinary-speech stop, no radio. */
export class NavigationSpeechController {
  private scope: string | null = null;
  private seen = new Set<string>();
  private active: {key: string; token: string} | null = null;

  constructor(private readonly port: SpeechPort) {}

  update(cue: NavigationSpeechCue | null, allowed: boolean): void {
    const scope = cue ? JSON.stringify([cue.planId, cue.generation]) : null;
    const key = cue ? JSON.stringify([scope, cue.cueId]) : null;
    if (this.active && (!allowed || this.active.key !== key)) this.cancel();
    if (!cue || !key) return;
    if (this.scope !== scope) {
      this.scope = scope;
      this.seen.clear();
    }
    if (this.seen.has(key) || this.seen.size >= 4096) return;
    this.seen.add(key);
    const text = cue.text.trim();
    if (!allowed || !text || text.length > 500) return;
    const token = 'navigation-' + ++nextToken;
    this.active = {key, token};
    void this.port.speakNavigationCue(token, text).catch(() => false).finally(() => {
      if (this.active?.token === token) this.active = null;
    });
  }

  cancel(): void {
    const active = this.active;
    this.active = null;
    if (active) void this.port.cancelNavigationCue(active.token).catch(() => undefined);
  }
}
