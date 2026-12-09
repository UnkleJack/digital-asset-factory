// Spreads AI calls out so free tiers aren't exhausted in a burst: a minimum gap between calls to
// the same provider, a daily call ceiling per provider (counted from generation_runs, so it
// survives restarts), and a cool-down after a provider reports it is rate-limited. A provider that
// is cooling down or at its ceiling is skipped and the next one in the fallback chain is used.

export interface PacingConfig {
  minSecondsBetweenCalls: number;
  dailyCallLimits: Record<string, number>;
  cooldownMinutes: number;
}

export class Pacer {
  private nextAllowed = new Map<string, number>();
  private cooledUntil = new Map<string, number>();
  private cfg: () => PacingConfig;
  private callsToday: (provider: string, sinceIso: string) => number;
  private now: () => number;
  private sleep: (ms: number) => Promise<void>;
  /** The shop's time zone (Settings → General), for times shown to the owner. Empty: UTC. */
  timeZone: () => string = () => '';

  constructor(cfg: () => PacingConfig, callsToday: (provider: string, sinceIso: string) => number, now: () => number = Date.now, sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))) {
    this.cfg = cfg;
    this.callsToday = callsToday;
    this.now = now;
    this.sleep = sleep;
  }

  /** Why this provider should be skipped right now, or null if it can be used. */
  blocked(provider: string): string | null {
    const until = this.cooledUntil.get(provider) ?? 0;
    if (until > this.now()) return `cooling down after a rate limit until ${clockTime(until, this.timeZone())}`;
    if (this.atDailyLimit(provider)) return `reached today's limit of ${this.cfg().dailyCallLimits[provider]} calls set in Settings → Generation → pacing`;
    return null;
  }

  /**
   * When a provider skipped right now can be used again: the end of its rate-limit rest, or the next UTC
   * midnight when it is at its daily limit. Null when it isn't held back.
   */
  freeAt(provider: string): string | null {
    const until = this.cooledUntil.get(provider) ?? 0;
    if (until > this.now()) return new Date(until).toISOString();
    if (this.atDailyLimit(provider)) {
      const next = new Date(this.now());
      next.setUTCHours(24, 0, 0, 0);
      return next.toISOString();
    }
    return null;
  }

  private atDailyLimit(provider: string): boolean {
    const limit = this.cfg().dailyCallLimits[provider] ?? 0;
    if (limit <= 0) return false;
    const day = new Date(this.now());
    day.setUTCHours(0, 0, 0, 0);
    return this.callsToday(provider, day.toISOString()) >= limit;
  }

  /** Waits for this provider's turn so calls are at least minSecondsBetweenCalls apart. */
  async wait(provider: string): Promise<void> {
    const gap = Math.max(0, this.cfg().minSecondsBetweenCalls) * 1000;
    if (!gap) return;
    const now = this.now();
    const at = Math.max(now, this.nextAllowed.get(provider) ?? 0);
    this.nextAllowed.set(provider, at + gap);
    if (at > now) await this.sleep(at - now);
  }

  /** The provider said "slow down": rest it for the cool-down period. */
  rateLimited(provider: string): void {
    const mins = this.cfg().cooldownMinutes;
    if (mins > 0) this.cooledUntil.set(provider, this.now() + mins * 60_000);
  }

  /** Today's calls against the daily ceiling (0 = no ceiling set) and whether the provider is resting after a rate limit. */
  usage(provider: string): { limit: number; used: number; coolingUntil: string | null } {
    const day = new Date(this.now());
    day.setUTCHours(0, 0, 0, 0);
    const until = this.cooledUntil.get(provider) ?? 0;
    return {
      limit: this.cfg().dailyCallLimits[provider] ?? 0,
      used: this.callsToday(provider, day.toISOString()),
      coolingUntil: until > this.now() ? new Date(until).toISOString() : null,
    };
  }

  status(): Record<string, string | null> {
    const ids = new Set([...this.cooledUntil.keys(), ...Object.keys(this.cfg().dailyCallLimits)]);
    return Object.fromEntries([...ids].map((id) => [id, this.blocked(id)]));
  }
}

/** "8:24 PM PST" in the given time zone, or "04:24 UTC" when there is none (or it isn't a real zone). */
export function clockTime(at: number | string, timeZone = ''): string {
  const d = new Date(at);
  if (timeZone) {
    try {
      return new Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }).format(d);
    } catch {
      // Unknown zone name: fall through to UTC.
    }
  }
  return `${d.toISOString().slice(11, 16)} UTC`;
}
