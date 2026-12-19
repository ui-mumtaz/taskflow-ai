// TaskFlow AI server: the HTTP routes. The flows (prompts, schemas, the tool) are in flows.ts (Lesson 6.2).
//   npm run ai  → http://localhost:3400/ai/summarize · /ai/suggest-title · /ai/plan-week · /ai/voice-task · /ai/photo-tasks
// Lesson 6.1: every route checks the login, the daily allowance (right before a model call) and, where safe, a cache.
import express from 'express';
import { GenkitError } from 'genkit';
import { AnswerCache } from './meter';
import {
  AUDIO_TYPES, DraftSchema, IMAGE_TYPES, InputSchema, MODEL, PlanInputSchema, QUICK_THINKING, TASKS_API, VOICE_TIMEOUT_MS,
  meter, photoTasks, planWeek, suggestTitle, summarizeTasks, voiceTask,
} from './flows';

// Lesson 6.1: answers we may reuse. Only where the same input must give the same answer: a title, a summary of the same tasks.
// Never "Plan my week": it reads your open tasks through a tool, and those change.
const titles = new AnswerCache<string>(500, 60 * 60_000); // an hour
const summaries = new AnswerCache<string>(200, 10 * 60_000); // ten minutes: tasks change during a day
// Lesson 1.3: pass Gemini's real problem on. A rate limit is a 429, not "our server crashed" (500).
const HTTP_STATUS: Record<string, number> = { INVALID_ARGUMENT: 400, UNAUTHENTICATED: 401, RESOURCE_EXHAUSTED: 429, UNAVAILABLE: 503, DEADLINE_EXCEEDED: 504 };

const app = express();
app.use(express.json());

// Our own streaming route (Lesson 1.2). Genkit's expressHandler misses the browser's disconnect,
// so a Stop click or a closed tab kept the model running, and we kept paying for its tokens.
app.post('/ai/summarize', async (req, res) => {
  const abort = new AbortController();
  res.on('close', () => { if (!res.writableFinished) abort.abort(); }); // the client went away before the end
  const send = (event: object) => res.write(`data: ${JSON.stringify(event)}\n\n`); // the SSE format streamFlow reads
  const start = () => { if (!res.headersSent) res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' }); };
  // check the contract first: a bad request gets a clear 400 and costs zero tokens
  const input = InputSchema.safeParse(req.body?.data);
  if (!input.success) {
    const message = input.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    res.status(400).json({ error: { status: 'INVALID_ARGUMENT', message } });
    return;
  }
  const who = await loggedIn(req, res, 'ask TaskFlow AI'); // Lesson 6.1: before, anyone who could reach :3400 spent our tokens
  if (!who) return;
  // Lesson 6.1: the same question about the same tasks (and the same chat so far) → the same answer, at no cost
  const key = AnswerCache.key(MODEL, input.data);
  const cached = summaries.get(key);
  if (cached !== undefined) {
    meter.cacheHit(who.user);
    console.log(`summarize: answered from the cache (${cached.length} characters, 0 tokens)`);
    start(); send({ message: cached }); send({ result: cached }); res.end();
    return;
  }
  if (!withinAllowance(who.user, res)) return;
  try {
    const { stream, output } = summarizeTasks.stream(input.data, { abortSignal: abort.signal, context: { auth: who } });
    for await (const chunk of stream) { start(); send({ message: chunk }); }
    const result = await output;
    summaries.set(key, result); // only a whole answer: a stopped stream is never cached
    start(); send({ result });
  } catch (e) {
    if (abort.signal.aborted) return; // nobody is listening any more
    const status = e instanceof GenkitError ? e.status : 'INTERNAL';
    const message = e instanceof Error ? e.message : String(e);
    if (!res.headersSent) { res.status(HTTP_STATUS[status] ?? 500).json({ error: { status, message } }); return; }
    send({ error: { status, message } }); // the stream already started: report the error as an event
  }
  res.end();
});

// Lesson 2.3: one short answer, no streaming. The browser aborts the fetch when the user types on: we stop too.
let suggestRequests = 0;
app.post('/ai/suggest-title', async (req, res) => {
  const n = ++suggestRequests;
  const abort = new AbortController();
  res.on('close', () => { if (!res.writableFinished) { abort.abort(); console.log(`suggest-title #${n} aborted by the client`); } });
  const input = DraftSchema.safeParse(req.body?.data);
  if (!input.success) {
    const message = input.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    res.status(400).json({ error: { status: 'INVALID_ARGUMENT', message } });
    return;
  }
  const who = await loggedIn(req, res, 'get title ideas');
  if (!who) return;
  // a draft is the whole input: "fix login safari thing" gets the same title for everyone, so one cache for all users
  const key = AnswerCache.key(MODEL, input.data.draft.toLowerCase().replace(/\s+/g, ' '));
  const cached = titles.get(key);
  if (cached !== undefined) {
    meter.cacheHit(who.user);
    console.log(`suggest-title #${n}: "${input.data.draft}" → "${cached}" from the cache, 0 tokens`);
    res.json({ result: cached });
    return;
  }
  if (!withinAllowance(who.user, res)) return;
  console.log(`suggest-title #${n}: "${input.data.draft}"`);
  try {
    const result = await suggestTitle(input.data, { abortSignal: abort.signal, context: { auth: who } });
    titles.set(key, result);
    res.json({ result });
  } catch (e) {
    if (abort.signal.aborted) return;
    const status = e instanceof GenkitError ? e.status : 'INTERNAL';
    res.status(HTTP_STATUS[status] ?? 500).json({ error: { status, message: e instanceof Error ? e.message : String(e) } });
  }
});

// Lesson 3.2: check the login BEFORE paying for a model call. A 401 lets the app refresh its token and retry.
// Lesson 5.1: shared by plan-week and voice-task. Returns the Authorization header, or answers the request itself.
// Lesson 6.1: every AI route now.
async function loggedIn(req: express.Request, res: express.Response, what: string): Promise<{ authorization: string; user: string } | null> {
  const authorization = req.headers.authorization ?? '';
  const me = await fetch(`${TASKS_API}/auth/me`, { headers: { Authorization: authorization } }).catch(() => null);
  if (!me?.ok) {
    res.status(me ? 401 : 503).json({ error: { status: me ? 'UNAUTHENTICATED' : 'UNAVAILABLE', message: me ? `Log in again to ${what}.` : 'The task server is not running.' } });
    return null;
  }
  return { authorization, user: String(((await me.json()) as { id: string | number }).id) };
}

/** Lesson 6.1: right before a model call, never earlier. A cached answer is free, so it's served even over the allowance. */
function withinAllowance(user: string, res: express.Response): boolean {
  if (meter.allows(user)) return true;
  const t = meter.today(user);
  console.log(`allowance: user ${user} used ${t.tokens} of ${t.allowance} tokens today, refused before the model call`);
  res.status(429).json({ error: { status: 'RESOURCE_EXHAUSTED', reason: 'daily-allowance', message: `You've used today's AI allowance (${t.allowance.toLocaleString('en-US')} tokens). It resets at midnight UTC.` } });
  return false;
}

// Lesson 6.1: today's numbers for the logged-in user. Free: no model call.
app.get('/ai/usage', async (req, res) => {
  const me = await fetch(`${TASKS_API}/auth/me`, { headers: { Authorization: req.headers.authorization ?? '' } }).catch(() => null);
  if (!me?.ok) { res.status(me ? 401 : 503).json({ error: { status: 'UNAUTHENTICATED', message: 'Log in again to see your AI usage.' } }); return; }
  const user = String(((await me.json()) as { id: string | number }).id);
  res.json({ model: MODEL, ...meter.today(user) });
});

// Lesson 3.1: one JSON answer, no streaming: half a plan is no use.
app.post('/ai/plan-week', async (req, res) => {
  const abort = new AbortController();
  res.on('close', () => { if (!res.writableFinished) abort.abort(); });
  const input = PlanInputSchema.safeParse(req.body?.data);
  if (!input.success) {
    const message = input.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    res.status(400).json({ error: { status: 'INVALID_ARGUMENT', message } });
    return;
  }
  const who = await loggedIn(req, res, 'plan your week');
  if (!who) return;
  if (!withinAllowance(who.user, res)) return;
  try {
    res.json({ result: await planWeek(input.data, { abortSignal: abort.signal, context: { auth: who } }) });
  } catch (e) {
    if (abort.signal.aborted) return;
    const status = e instanceof GenkitError ? e.status : 'INTERNAL';
    res.status(HTTP_STATUS[status] ?? 500).json({ error: { status, message: e instanceof Error ? e.message : String(e) } });
  }
});

// Lesson 5.1: a file comes as it is, raw bytes (no JSON, no base64 on the way in: a third smaller).
// Lesson 5.2: the second media route, so the checks live in one place: type, size, login, a deadline, errors.
async function mediaRoute<T extends string>(req: express.Request, res: express.Response, opts: {
  name: string; types: readonly T[]; what: string; minBytes: number; run: (base64: string, type: T, abortSignal: AbortSignal, who: { authorization: string; user: string }) => Promise<unknown>;
}): Promise<void> {
  const abort = new AbortController();
  res.on('close', () => { if (!res.writableFinished) abort.abort(); });
  const contentType = (req.headers['content-type'] ?? '').split(';')[0].trim(); // "audio/webm;codecs=opus" → "audio/webm"
  const type = opts.types.find((t) => t === contentType);
  if (!type || !Buffer.isBuffer(req.body) || req.body.length < opts.minBytes) {
    res.status(400).json({ error: { status: 'INVALID_ARGUMENT', message: `Send ${opts.what}: ${opts.types.join(', ')}.` } });
    return;
  }
  const who = await loggedIn(req, res, opts.name === 'voice-task' ? 'speak a task' : 'read your notes');
  if (!who) return;
  if (!withinAllowance(who.user, res)) return;
  console.log(`${opts.name}: ${type}, ${(req.body.length / 1024).toFixed(1)} kB`);
  // Lesson 5.1: a real voice note waited 150 s with no answer, and the page said "Listening…" the whole time.
  // Stop waiting after 60 s: the user gets an answer, and we stop the model call.
  const deadline = AbortSignal.timeout(VOICE_TIMEOUT_MS);
  try {
    const signal = AbortSignal.any([abort.signal, deadline]);
    res.json({ result: await opts.run(req.body.toString('base64'), type, signal, who) });
  } catch (e) {
    if (abort.signal.aborted) return;
    if (deadline.aborted) {
      console.log(`${opts.name}: no answer in ${VOICE_TIMEOUT_MS / 1000} s, stopped`);
      res.status(504).json({ error: { status: 'DEADLINE_EXCEEDED', message: 'TaskFlow AI took too long to answer.' } });
      return;
    }
    const status = e instanceof GenkitError ? e.status : 'INTERNAL';
    res.status(HTTP_STATUS[status] ?? 500).json({ error: { status, message: e instanceof Error ? e.message : String(e) } });
  }
}

// The app sends 16 kHz mono WAV: 32 kB a second, 960 kB for its 30-second cap. 1 MB is the most we take.
app.post('/ai/voice-task', express.raw({ type: 'audio/*', limit: '1mb' }), (req, res) =>
  mediaRoute(req, res, { name: 'voice-task', types: AUDIO_TYPES, what: 'a voice recording', minBytes: 1000,
    run: (audio, contentType, abortSignal, who) => voiceTask({ audio, contentType }, { abortSignal, context: { auth: who } }) }));

// Lesson 5.2: the app shrinks a photo to at most 1,600 px (a JPEG of a few hundred kB). 2 MB is the most we take.
app.post('/ai/photo-tasks', express.raw({ type: 'image/*', limit: '2mb' }), (req, res) =>
  mediaRoute(req, res, { name: 'photo-tasks', types: IMAGE_TYPES, what: 'a photo', minBytes: 1000,
    run: (image, contentType, abortSignal, who) => photoTasks({ image, contentType }, { abortSignal, context: { auth: who } }) }));

// Lesson 5.1: express.raw answers a too-big body with its own HTML page. Our app reads JSON errors.
app.use((err: { type?: string; status?: number }, _req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (err.type === 'entity.too.large') {
    const message = _req.path === '/ai/photo-tasks' ? 'That photo is too big. Send one under 2 MB.' : 'That recording is too long. Keep it under 30 seconds.';
    res.status(413).json({ error: { status: 'INVALID_ARGUMENT', message } });
    return;
  }
  next(err);
});

// AI 6.3: on the host the AI server listens only on 127.0.0.1; the API in front of it is the one public port.
const AI_PORT = Number(process.env.AI_PORT ?? 3400);
const AI_HOST = process.env.AI_HOST; // unset locally: every interface, as before
const ready = () => console.log(`TaskFlow AI on http://${AI_HOST ?? 'localhost'}:${AI_PORT} (${MODEL}, quick thinking ${QUICK_THINKING})`);
if (AI_HOST) app.listen(AI_PORT, AI_HOST, ready); else app.listen(AI_PORT, ready);
