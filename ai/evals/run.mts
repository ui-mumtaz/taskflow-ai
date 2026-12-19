// Lesson 6.2: evals. Run the real flows on a fixed set of inputs and score every answer, so a new prompt
// or a new model can't make TaskFlow AI worse without us seeing it.
//   npm run eval                                   → every case once, against GEMINI_MODEL
//   npm run eval -- --repeat 3                     → each case 3 times: a model doesn't answer the same way twice
//   npm run eval -- --save ai/evals/baseline.json  → keep this run as the bar
//   npm run eval -- --baseline ai/evals/baseline.json → compare; exit code 1 if any check got worse
//   npm run eval -- --only titles | plan · --case safari · --no-judge
// No server needed: the flows run in this process. "Plan my week" reads its open tasks from a fake task API
// started here, so every case decides exactly which tasks the user already has.
import { once } from 'node:events';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { parseArgs } from 'node:util';
import express from 'express';
import { PLAN_CASES, TITLE_CASES } from './cases.ts';
import { type Check, checkPlan, checkTitle } from './checks.ts';

const { values: args } = parseArgs({
  options: {
    only: { type: 'string' }, case: { type: 'string' }, repeat: { type: 'string', default: '1' },
    save: { type: 'string' }, baseline: { type: 'string' }, 'no-judge': { type: 'boolean', default: false },
  },
});
const REPEAT = Math.max(1, Number(args.repeat));

// The fake task API: GET /api/tasks returns this case's open tasks. Started BEFORE flows.ts reads TASKS_API.
let open: string[] = [];
const fake = express().get('/api/tasks', (_req, res) => { res.json(open.map((title, i) => ({ id: i + 1, title, done: false }))); });
const fakeServer = fake.listen(0);
await once(fakeServer, 'listening');
process.env.TASKS_API = `http://localhost:${(fakeServer.address() as AddressInfo).port}/api`;
const { MODEL, meter, planWeek, suggestTitle } = await import('../flows.ts');
const { JUDGE_MODEL, judge } = await import('./judge.ts'); // after TASKS_API too: it imports flows.ts

// Gemini was overloaded for hours in Lesson 6.1. A 503 is not a wrong answer: wait and try again, then report it apart.
async function retrying<T>(what: string, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run(AbortSignal.timeout(180_000));
    } catch (e) {
      const text = `${(e as { status?: string }).status ?? ''} ${e instanceof Error ? e.message : e}`;
      // a daily quota ("20 requests per day") won't come back in a minute: stop, don't burn time retrying
      if (attempt >= 4 || /per day/i.test(text) || !/UNAVAILABLE|RESOURCE_EXHAUSTED|DEADLINE|503|429|overloaded|abort/i.test(text)) throw e;
      console.log(`    ${what}: ${text.trim().slice(0, 90)} → retry ${attempt} in ${attempt * 20} s`);
      await new Promise((r) => setTimeout(r, attempt * 20_000));
    }
  }
}

type Tally = Record<string, Record<string, [passed: number, runs: number]>>; // case → check → [passed, runs]
const tally: Tally = {};
const errors: string[] = [];
let quotaGone = ''; // a daily quota error: every later call would fail too, so the run stops
const isDailyQuota = (e: unknown) => /per day|exceeded your current quota/i.test(e instanceof Error ? e.message : String(e));
function failedCall(id: string, e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  errors.push(`${id}: ${message}`);
  console.log(`  ! ${id}: ${message.slice(0, 160)}`);
  if (isDailyQuota(e)) quotaGone = message;
}
const times: number[] = [];
function count(id: string, checks: Check[]) {
  const t = (tally[id] ??= {});
  for (const c of checks) { const [p, n] = t[c.name] ?? [0, 0]; t[c.name] = [p + (c.pass ? 1 : 0), n + 1]; }
}
const failed = (checks: Check[]) => checks.filter((c) => !c.pass).map((c) => c.name + (c.detail ? ` (${c.detail})` : ''));
const context = { auth: { user: 'eval', authorization: 'Bearer eval' } };
const wanted = <T extends { id: string }>(cases: T[]) => cases.filter((c) => !args.case || c.id === args.case);

console.log(`evals: ${MODEL} under test, judge ${args['no-judge'] ? 'off' : JUDGE_MODEL}, each case ${REPEAT}×`);

if (args.only !== 'plan') {
  console.log('\nsuggest-title');
  for (const c of wanted(TITLE_CASES)) {
    for (let r = 0; r < REPEAT; r++) {
      try {
        const t0 = Date.now();
        const title = await retrying(c.id, (abortSignal) => suggestTitle({ draft: c.draft }, { abortSignal, context }));
        times.push(Date.now() - t0);
        const checks = checkTitle(title, c);
        if (!args['no-judge']) {
          const v = await retrying(`${c.id} judge`, (signal) => judge(c.draft, title, signal));
          checks.push({ name: 'judge: starts with a verb', pass: v.startsWithVerb, detail: v.reason });
          if (c.judgeMeaning !== false) checks.push({ name: 'judge: same task', pass: v.sameTask, detail: v.reason });
        }
        count(c.id, checks);
        const bad = failed(checks);
        console.log(`  ${bad.length ? '✗' : '✓'} ${c.id.padEnd(10)} ${JSON.stringify(c.draft).padEnd(36)} → ${JSON.stringify(title)}${bad.length ? `\n      failed: ${bad.join('; ')}` : ''}`);
      } catch (e) {
        failedCall(c.id, e);
      }
      if (quotaGone) break;
    }
    if (quotaGone) break;
  }
}

if (args.only !== 'titles' && !quotaGone) {
  console.log('\nplan-week');
  for (const c of wanted(PLAN_CASES)) {
    for (let r = 0; r < REPEAT; r++) {
      open = c.open;
      try {
        const t0 = Date.now();
        const plan = await retrying(c.id, (abortSignal) => planWeek({ text: c.text }, { abortSignal, context }));
        times.push(Date.now() - t0);
        const checks = checkPlan(plan, c);
        count(c.id, checks);
        const bad = failed(checks);
        const got = plan.tasks.map((t) => `${t.title} (${t.day})`).join(' | ') || 'no new tasks';
        console.log(`  ${bad.length ? '✗' : '✓'} ${c.id.padEnd(14)} → ${got}${plan.alreadyHave.length ? ` · already: ${plan.alreadyHave.join(' | ')}` : ''}` +
          `${bad.length ? `\n      failed: ${bad.join('; ')}` : ''}`);
      } catch (e) {
        failedCall(c.id, e);
      }
      if (quotaGone) break;
    }
    if (quotaGone) break;
  }
}
if (quotaGone) console.log('\nstopped: the daily quota is used up. The score below is NOT a full run.');

// The score: every check of every run. One number to compare, and the list behind it.
let passed = 0, total = 0;
for (const checks of Object.values(tally)) for (const [p, n] of Object.values(checks)) { passed += p; total += n; }
const app = meter.today('eval'), judged = meter.today('eval-judge');
const median = times.sort((a, b) => a - b)[Math.floor(times.length / 2)] ?? 0;
console.log(`\nscore: ${passed}/${total} checks (${total ? ((passed / total) * 100).toFixed(1) : 0}%) · ${errors.length} errors`);
const dollars = (t: typeof app) => (t.unpriced ? `no price for ${t.unpriced} calls` : `$${t.cost.toFixed(4)}`);
console.log(`cost: app ${app.calls} calls, ${app.tokens} tokens, ${dollars(app)} · judge ${judged.calls} calls, ${judged.tokens} tokens, ${dollars(judged)} · median answer ${(median / 1000).toFixed(1)} s`);

const result = { model: MODEL, judge: args['no-judge'] ? null : JUDGE_MODEL, at: new Date().toISOString(), repeat: REPEAT, passed, total, errors, tally };
if (args.save && quotaGone) console.log(`not saved: a partial run is no baseline`);
else if (args.save) { writeFileSync(args.save, JSON.stringify(result, null, 1) + '\n'); console.log(`saved ${args.save}`); }

// Compare with the bar: a check that passed more often before is a regression, whatever the total says.
let exitCode = errors.length ? 2 : 0;
if (args.baseline) {
  if (!existsSync(args.baseline)) throw new Error(`No baseline at ${args.baseline}. Save one first with --save.`);
  const base = JSON.parse(readFileSync(args.baseline, 'utf8')) as typeof result;
  const worse: string[] = [], better: string[] = [];
  for (const [id, checks] of Object.entries(tally)) {
    for (const [name, [p, n]] of Object.entries(checks)) {
      const b = base.tally[id]?.[name];
      if (!b) continue;
      const now = p / n, before = b[0] / b[1];
      if (now < before) worse.push(`${id} · ${name}: ${b[0]}/${b[1]} → ${p}/${n}`);
      if (now > before) better.push(`${id} · ${name}: ${b[0]}/${b[1]} → ${p}/${n}`);
    }
  }
  console.log(`\nvs baseline (${base.model}, ${base.at.slice(0, 16)}): ${base.passed}/${base.total} → ${passed}/${total}`);
  for (const w of worse) console.log(`  worse  ${w}`);
  for (const b of better) console.log(`  better ${b}`);
  if (worse.length) exitCode = 1;
  console.log(worse.length ? `✗ ${worse.length} checks got worse` : '✓ nothing got worse');
}

fakeServer.close();
process.exit(exitCode);
