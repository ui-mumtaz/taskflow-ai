// Lesson 6.1: npx tsx ai/meter.test.ts. No key, no network: a clock we move by hand.
import assert from 'node:assert/strict';
import { AnswerCache, Meter, costOf, tokensOf } from './meter';

// costOf: 1M input + 1M output on gemini-3.8-flash = $0.75 + $3.75
assert.equal(costOf('gemini-3.8-flash', { inputTokens: 1_000_000, outputTokens: 1_000_000 }), 4.5);
// thinking is billed as output
assert.equal(costOf('gemini-3.8-flash', { inputTokens: 0, outputTokens: 0, thoughtsTokens: 1_000_000 }), 3.75);
// cached input costs a tenth: 1M input of which 800k cached = 200k × 0.75 + 800k × 0.075 = 0.15 + 0.06
assert.ok(Math.abs(costOf('gemini-3.8-flash', { inputTokens: 1_000_000, cachedContentTokens: 800_000 })! - 0.21) < 1e-12);
// an unknown price is null, never a guess
assert.equal(costOf('gemini-3.5-flash', { inputTokens: 100 }), null);
assert.equal(tokensOf({ inputTokens: 300, outputTokens: 20, thoughtsTokens: 80 }), 400);
console.log('costOf: 5 checks passed');

let now = Date.parse('2026-12-18T10:00:00Z');
const meter = new Meter(1000, () => now);
meter.record('u1', 'plan-week', 'gemini-3.8-flash', { inputTokens: 400, outputTokens: 50 }); // the tool round
meter.record('u1', 'plan-week', 'gemini-3.8-flash', { inputTokens: 450, outputTokens: 60 }); // the answer
meter.record('u2', 'suggest-title', 'gemini-3.8-flash', { inputTokens: 40, outputTokens: 8 });
let t = meter.today('u1');
assert.equal(t.calls, 2);
assert.equal(t.tokens, 960);
assert.equal(t.left, 40);
assert.ok(meter.allows('u1')); // 40 left: one more call may go
meter.record('u1', 'suggest-title', 'gemini-3.5-flash', { inputTokens: 40, outputTokens: 8 });
t = meter.today('u1');
assert.equal(t.left, 0);
assert.equal(t.unpriced, 1); // counted in tokens, not in dollars
assert.ok(!meter.allows('u1')); // over: the next call is refused before it costs anything
assert.ok(meter.allows('u2')); // another user is not affected
now = Date.parse('2026-12-19T00:00:01Z'); // a new day (UTC)
assert.ok(meter.allows('u1'));
assert.equal(meter.today('u1').tokens, 0);
meter.cacheHit('u1');
assert.equal(meter.today('u1').cachedAnswers, 1);
console.log('Meter: 11 checks passed');

const cache = new AnswerCache<string>(2, 60_000, () => now);
const k = AnswerCache.key('gemini-3.8-flash', 'fix login safari thing');
assert.equal(k, AnswerCache.key('gemini-3.8-flash', 'fix login safari thing')); // same parts, same key
assert.notEqual(k, AnswerCache.key('gemini-3.5-flash', 'fix login safari thing')); // another model is another answer
cache.set(k, 'Fix Safari login bug');
assert.equal(cache.get(k), 'Fix Safari login bug');
now += 60_001; // expired
assert.equal(cache.get(k), undefined);
cache.set('a', '1'); cache.set('b', '2'); cache.get('a'); cache.set('c', '3'); // full: the oldest insert goes
assert.equal(cache.size, 2);
assert.equal(cache.get('a'), undefined);
assert.equal(cache.get('c'), '3');
console.log('AnswerCache: 7 checks passed');
