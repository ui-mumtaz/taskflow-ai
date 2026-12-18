// Lesson 6.1: cost control. Three small pieces, no model call in here, so all of it is tested without a key:
//   costOf   what one model call cost, from the usage Gemini reports
//   Meter    every call, per user and per day: tokens, dollars, and a daily allowance checked BEFORE the next call
//   AnswerCache  the same question twice → the second answer costs nothing
import { createHash } from 'node:crypto';

export interface Usage {
  inputTokens?: number;
  outputTokens?: number;
  thoughtsTokens?: number;
  cachedContentTokens?: number;
}

// Standard tier, USD per 1M tokens, aistudio.google.com/docs/pricing (read 2026-12-18; the 3.8 prices double on 2027-01-01).
// Thinking tokens are billed as output. Cached input costs 10%. gemini-3.5-flash is no longer on the page: no price, no guess.
export const PRICES: Record<string, { input: number; output: number; cached: number }> = {
  'gemini-3.8-flash': { input: 0.75, output: 3.75, cached: 0.075 },
  'gemini-3.6-flash': { input: 0.75, output: 3.75, cached: 0.075 },
};

/** Dollars for one call, or null when we don't know the model's price (we never invent one). */
export function costOf(model: string, u: Usage): number | null {
  const p = PRICES[model];
  if (!p) return null;
  const cached = u.cachedContentTokens ?? 0;
  const input = (u.inputTokens ?? 0) - cached; // inputTokens includes the cached part
  const output = (u.outputTokens ?? 0) + (u.thoughtsTokens ?? 0); // Gemini reports thinking apart, bills it as output
  return (input * p.input + cached * p.cached + output * p.output) / 1_000_000;
}

/** Billed tokens of one call: everything we send, everything it writes, thinking included. */
export const tokensOf = (u: Usage) => (u.inputTokens ?? 0) + (u.outputTokens ?? 0) + (u.thoughtsTokens ?? 0);

export interface Call { at: number; user: string; route: string; model: string; usage: Usage; tokens: number; cost: number | null }

export interface Today { calls: number; tokens: number; cost: number; unpriced: number; allowance: number; left: number; cachedAnswers: number }

const day = (ms: number) => new Date(ms).toISOString().slice(0, 10); // UTC day: the allowance resets at midnight UTC

export class Meter {
  private readonly calls: Call[] = [];
  private readonly cacheHits = new Map<string, number>(); // `${user}|${day}` → answers served from the cache

  constructor(readonly allowance: number, private readonly now: () => number = Date.now) {}

  /** One model call. A tool loop makes several: each one is recorded (Lesson 6.1's real bug). */
  record(user: string, route: string, model: string, usage: Usage): Call {
    const call = { at: this.now(), user, route, model, usage, tokens: tokensOf(usage), cost: costOf(model, usage) };
    this.calls.push(call);
    return call;
  }

  cacheHit(user: string): void {
    const key = `${user}|${day(this.now())}`;
    this.cacheHits.set(key, (this.cacheHits.get(key) ?? 0) + 1);
  }

  today(user: string): Today {
    const d = day(this.now());
    const mine = this.calls.filter((c) => c.user === user && day(c.at) === d);
    const tokens = mine.reduce((s, c) => s + c.tokens, 0);
    return {
      calls: mine.length,
      tokens,
      cost: mine.reduce((s, c) => s + (c.cost ?? 0), 0),
      unpriced: mine.filter((c) => c.cost === null).length,
      allowance: this.allowance,
      left: Math.max(0, this.allowance - tokens),
      cachedAnswers: this.cacheHits.get(`${user}|${d}`) ?? 0,
    };
  }

  /** Checked before a call: a refusal costs nothing. One call may go over: we can't know its size in advance. */
  allows(user: string): boolean {
    return this.today(user).left > 0;
  }
}

/** A small in-memory cache: at most `max` answers, each for `ttlMs`. The oldest goes first when it's full. */
export class AnswerCache<T> {
  private readonly items = new Map<string, { value: T; until: number }>();

  constructor(private readonly max: number, private readonly ttlMs: number, private readonly now: () => number = Date.now) {}

  /** Everything that changes the answer goes into the key: the model, the prompt, the data. Never less. */
  static key(...parts: unknown[]): string {
    return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  }

  get(key: string): T | undefined {
    const hit = this.items.get(key);
    if (!hit) return undefined;
    if (hit.until <= this.now()) { this.items.delete(key); return undefined; }
    return hit.value;
  }

  set(key: string, value: T): void {
    this.items.delete(key); // re-insert at the end: the newest
    this.items.set(key, { value, until: this.now() + this.ttlMs });
    while (this.items.size > this.max) this.items.delete(this.items.keys().next().value!);
  }

  get size(): number { return this.items.size; }
}
