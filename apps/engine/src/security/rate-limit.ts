// Small in-memory sliding-window limiter. One process serves the API (ROLE=all
// or ROLE=store), so process memory is the right scope; a restart forgets the
// counters, which only ever errs towards letting someone back in.
//
// Memory is bounded: past maxKeys, keys whose window has fully expired are
// swept, and if that isn't enough the oldest keys are dropped.

export class RateLimiter {
  private hits = new Map<string, number[]>();

  constructor(
    readonly limit: number,
    readonly windowMs: number,
    private readonly maxKeys = 20_000,
  ) {}

  private recent(key: string, now: number): number[] {
    const list = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (list.length) this.hits.set(key, list);
    else this.hits.delete(key);
    return list;
  }

  /** True when `key` has used up its allowance (does not record anything). */
  isLimited(key: string, now = Date.now()): boolean {
    return this.recent(key, now).length >= this.limit;
  }

  /** Record one event for `key`. Returns true if it went over the limit. */
  hit(key: string, now = Date.now()): boolean {
    const list = this.recent(key, now);
    if (list.length >= this.limit) return true;
    list.push(now);
    this.hits.set(key, list);
    this.bound(now);
    return false;
  }

  /** Seconds until the oldest counted event leaves the window. */
  retryAfter(key: string, now = Date.now()): number {
    const list = this.recent(key, now);
    if (!list.length) return 0;
    return Math.max(1, Math.ceil((list[0] + this.windowMs - now) / 1000));
  }

  reset(key: string): void {
    this.hits.delete(key);
  }

  private bound(now: number) {
    if (this.hits.size <= this.maxKeys) return;
    for (const [k, v] of this.hits) if (!v.some((t) => now - t < this.windowMs)) this.hits.delete(k);
    // Still too many live keys (a flood of distinct IPs): drop the oldest.
    const excess = this.hits.size - this.maxKeys;
    if (excess > 0) {
      let i = 0;
      for (const k of this.hits.keys()) { if (i++ >= excess) break; this.hits.delete(k); }
    }
  }
}

export const TOO_MANY = 'Demasiados intentos. Espera unos minutos y vuelve a intentarlo.';
