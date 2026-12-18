// TaskFlow AI server (Lessons 1.1–5.1): a streaming Genkit flow behind Express, with chat history, a title helper,
// and "Plan my week": one sentence in, a checked list of tasks out. Lesson 3.2: Gemini reads your open tasks first (a tool).
// Lesson 5.1: speak a task. A voice note in, what Gemini heard and the tasks in it out.
// Lesson 5.2: a photo of your notes (a whiteboard, sticky notes) in, what Gemini read and the tasks in it out.
// Lesson 6.1: cost control. Every model call is metered per user (tokens and dollars), each user has a daily allowance
// checked BEFORE the call, and a repeated question is answered from a cache. GET /ai/usage → today's numbers.
//   npm run ai  → http://localhost:3400/ai/summarize · /ai/suggest-title · /ai/plan-week · /ai/voice-task · /ai/photo-tasks
// The Gemini key is read from .env (GEMINI_API_KEY). It never reaches the browser.
import express from 'express';
import { GenkitError, genkit, z } from 'genkit';
import { googleAI } from '@genkit-ai/google-genai';
import type { ModelMiddleware } from 'genkit/model';
import { dropKnown } from './plan-check';
import { AnswerCache, Meter } from './meter';

if (!process.env.GEMINI_API_KEY) {
  console.error('GEMINI_API_KEY is missing. Copy .env.example to .env and paste your key from https://aistudio.google.com/apikey');
  process.exit(1); // fail fast: better a red terminal now than a 400 in front of a user later
}

const ai = genkit({ plugins: [googleAI()] });

// Lesson 1.3: the free tier allows 20 requests per day PER MODEL. GEMINI_MODEL switches models without a code change.
const MODEL = process.env.GEMINI_MODEL ?? 'gemini-3.8-flash';

// Lesson 5.1: the least thinking a quick answer needs. MINIMAL was measured on gemini-3.5-flash (Lessons 2.3, 3.1);
// gemini-3.8-flash refuses it with a 400 ("THINKING_LEVEL_MINIMAL is not supported for this model"). Override per model.
const QUICK_THINKING = process.env.GEMINI_QUICK_THINKING ?? (MODEL.startsWith('gemini-3.5') ? 'MINIMAL' : 'LOW');

// Lesson 6.1: tokens per user per day (UTC), checked before every model call. GET /ai/usage shows where you are.
const meter = new Meter(Number(process.env.AI_DAILY_TOKENS ?? 50_000));

/** Lesson 6.1: a model middleware runs around EVERY model call, the tool loop's included. The answer's `usage` does not:
 * it reports the last call only, so a plan with a tool round was logged smaller than it was since Lesson 3.2. */
function metered(context: { auth?: { user?: string } } | undefined, route: string): ModelMiddleware {
  return async (req, next) => {
    const res = await next(req);
    const call = meter.record(context?.auth?.user ?? 'unknown', route, MODEL, res.usage ?? {});
    const cached = call.usage.cachedContentTokens ? ` (${call.usage.cachedContentTokens} cached)` : '';
    console.log(`  meter ${route}: ${call.tokens} tokens${cached}, ${call.cost === null ? 'no price' : `$${call.cost.toFixed(6)}`}`);
    return res;
  };
}

// Lesson 6.1: answers we may reuse. Only where the same input must give the same answer: a title, a summary of the same tasks.
// Never "Plan my week": it reads your open tasks through a tool, and those change.
const titles = new AnswerCache<string>(500, 60 * 60_000); // an hour
const summaries = new AnswerCache<string>(200, 10 * 60_000); // ten minutes: tasks change during a day

// Limits = cost control: every character we send to Gemini is paid for as input tokens.
const TaskSchema = z.object({ title: z.string().max(200), notes: z.string().max(300), done: z.boolean() });

// Lesson 1.3: the earlier turns of the chat. The model has no memory: we send them with every question.
const MessageSchema = z.object({ role: z.enum(['user', 'model']), text: z.string().max(4000) });

const InputSchema = z.object({
  tasks: z.array(TaskSchema).max(100),
  question: z.string().min(1).max(500),
  history: z.array(MessageSchema).max(20).default([]), // a hard cap: a long chat must not grow the bill forever
});

export const summarizeTasks = ai.defineFlow(
  {
    name: 'summarizeTasks',
    inputSchema: InputSchema,
    outputSchema: z.string(),
    streamSchema: z.string(), // each chunk is a piece of the answer's text
  },
  async ({ tasks, question, history }, { sendChunk, abortSignal, context }) => {
    const list = tasks.map((t) => `- [${t.done ? 'x' : ' '}] ${t.title}${t.notes ? ` (${t.notes})` : ''}`).join('\n');
    console.log(`prompt: ${tasks.length} tasks, ${list.length} characters, ${history.length} history messages`);
    const started = Date.now();
    const { stream, response } = ai.generateStream({
      model: googleAI.model(MODEL),
      system: 'You are TaskFlow AI, a friendly assistant inside a task manager. Answer in Markdown, in at most 5 short bullet points. Only use the tasks you are given.',
      messages: history.map((m) => ({ role: m.role, content: [{ text: m.text }] })), // the conversation so far
      prompt: `My tasks ([x] = done):\n${list}\n\n${question}`,
      config: { thinkingConfig: { thinkingLevel: 'LOW' } }, // a summary needs no deep reasoning
      use: [metered(context, 'summarize')],
      abortSignal, // the browser went away (Stop, new question, closed tab) → stop paying for tokens
    });
    abortSignal.addEventListener('abort', () => console.log(`aborted by the client after ${Date.now() - started} ms`));
    let chunks = 0;
    for await (const chunk of stream) {
      if (chunks++ === 0) console.log(`first chunk after ${Date.now() - started} ms`);
      sendChunk(chunk.text); // → one SSE event: data: {"message":"..."}
    }
    const done = await response;
    console.log(`${chunks} chunks, done after ${Date.now() - started} ms`);
    console.log('usage', done.usage);
    return done.text;
  },
);

// Lesson 2.3: turn a rough draft ("fix login safari thing") into one clear task title. Short in, short out: cheap.
const DraftSchema = z.object({ draft: z.string().trim().min(3).max(80) });

export const suggestTitle = ai.defineFlow(
  { name: 'suggestTitle', inputSchema: DraftSchema, outputSchema: z.string() },
  async ({ draft }, { abortSignal, context }) => {
    const started = Date.now();
    const { text, usage } = await ai.generate({
      model: googleAI.model(MODEL),
      system: 'You rewrite rough to-do notes into ONE clear, actionable task title. Start with a verb. At most 60 characters. Plain text only: no quotes, no Markdown, no full stop.',
      prompt: draft,
      // a 4-word title needs no reasoning: LOW spent 183 thinking tokens (and 40 s) on "Fix Safari login bug"
      config: { thinkingConfig: { thinkingLevel: QUICK_THINKING } },
      use: [metered(context, 'suggest-title')],
      abortSignal,
    });
    const title = text.trim().replace(/^["']|["'.]$/g, '').slice(0, 80);
    console.log(`suggest-title "${draft}" → "${title}" in ${Date.now() - started} ms`, usage);
    return title;
  },
);

// Lesson 3.1: "Plan my week". The schema is the contract: Genkit sends it to Gemini as a JSON schema
// (the model can only answer in this shape), then checks the answer against it before we ever see it.
const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday', 'Anytime'] as const;

const PlannedTaskSchema = z.object({
  title: z.string().min(3).max(80).describe('A short, actionable task title that starts with a verb'),
  notes: z.string().max(200).describe('Times, places or details from the text. Empty if there are none'),
  day: z.enum(DAYS).describe('The day the task belongs to. Anytime if the text names no day'),
});

// Lesson 3.2: tasks may be empty now: everything in the sentence can already be on the list.
const PlanSchema = z.object({
  tasks: z.array(PlannedTaskSchema).max(8),
  alreadyHave: z.array(z.string()).max(8)
    .describe('Exact titles from listOpenTasks that the text asks for again. Never plan these as new tasks'),
});

const PlanInputSchema = z.object({ text: z.string().trim().min(10).max(500) });

// Lesson 3.2: the task API, called with the USER's token. The AI server has no access of its own.
const TASKS_API = process.env.TASKS_API ?? 'http://localhost:3000/api';

// A tool = a function Gemini may ask us to run. Read-only, titles only: the smallest thing that does the job.
export const listOpenTasks = ai.defineTool(
  {
    name: 'listOpenTasks',
    description: "Lists the user's open TaskFlow tasks (titles only). Call it before planning, so you never plan a task the user already has.",
    inputSchema: z.object({}),
    outputSchema: z.array(z.string()),
  },
  async (_input, { context }) => {
    const res = await fetch(`${TASKS_API}/tasks`, { headers: { Authorization: context.auth?.authorization ?? '' } });
    if (!res.ok) throw new GenkitError({ status: 'UNAVAILABLE', message: `The task list answered ${res.status}.` });
    const tasks = (await res.json()) as { title: string; done: boolean }[];
    const open = tasks.filter((t) => !t.done).map((t) => t.title);
    console.log(`tool listOpenTasks: ${open.length} open tasks`);
    return open;
  },
);

export const planWeek = ai.defineFlow(
  { name: 'planWeek', inputSchema: PlanInputSchema, outputSchema: PlanSchema },
  async ({ text }, { abortSignal, context }) => {
    const started = Date.now();
    const { output, usage, messages } = await ai.generate({
      model: googleAI.model(MODEL),
      system: 'You turn a person\'s plans for the week into separate tasks. One task per thing to do. Never invent tasks. ' +
        'First call listOpenTasks. Anything the user already has goes into alreadyHave, with its existing title, not into tasks.',
      prompt: text,
      tools: [listOpenTasks],
      maxTurns: 2, // one tool round, then the answer: a loop can't run up the bill
      output: { schema: PlanSchema },
      config: { thinkingConfig: { thinkingLevel: QUICK_THINKING } },
      context, // the user's token travels with the request, down to the tool
      use: [metered(context, 'plan-week')], // both calls: the tool round and the answer
      abortSignal,
    });
    if (!output) throw new GenkitError({ status: 'INTERNAL', message: 'The model returned no plan.' });
    const parts = messages.flatMap((m) => m.content);
    const toolCalls = parts.filter((p) => p.toolRequest).map((p) => p.toolRequest!.name);
    // what the tool really returned is in the conversation: check the answer against it
    const open = parts.flatMap((p) => (p.toolResponse?.name === 'listOpenTasks' ? (p.toolResponse.output as string[]) : []));
    const plan = dropKnown(output, open);
    console.log(`plan-week: model ${output.tasks.length} new / ${output.alreadyHave.length} already there → checked ${plan.tasks.length} / ${plan.alreadyHave.length}, tools [${toolCalls}] in ${Date.now() - started} ms`, usage);
    return plan;
  },
);

// Lesson 5.1: speak a task. Gemini hears the recording itself: no separate speech-to-text service, one call.
// Audio costs 25 input tokens per second on Gemini 3 (measured: 115 for 4.6 s), so the browser stops at 30 seconds.
const VOICE_TIMEOUT_MS = Number(process.env.VOICE_TIMEOUT_MS ?? 60_000);
const AUDIO_TYPES = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/wav', 'audio/mpeg'] as const;

const VoiceSchema = z.object({
  heard: z.string().max(600).describe('What the person said, word for word. Empty if there was no speech'),
  tasks: z.array(PlannedTaskSchema).max(5).describe('One task per thing the person wants to do. Empty if they asked for nothing'),
});

const VoiceInputSchema = z.object({ audio: z.string().min(1), contentType: z.enum(AUDIO_TYPES) });

export const voiceTask = ai.defineFlow(
  { name: 'voiceTask', inputSchema: VoiceInputSchema, outputSchema: VoiceSchema },
  async ({ audio, contentType }, { abortSignal, context }) => {
    const started = Date.now();
    const { output, usage } = await ai.generate({
      model: googleAI.model(MODEL),
      system: 'You listen to a short voice note and turn it into to-do tasks. First write down exactly what you heard. ' +
        'Then one task per thing the person wants to do. Never invent tasks: if they ask for nothing, tasks is empty.',
      // the recording travels inline, base64 in a data URL: fine for a few hundred kB (the limit is 20 MB per request)
      prompt: [{ media: { url: `data:${contentType};base64,${audio}`, contentType } }],
      output: { schema: VoiceSchema },
      config: { thinkingConfig: { thinkingLevel: QUICK_THINKING } },
      use: [metered(context, 'voice-task')],
      abortSignal,
    });
    if (!output) throw new GenkitError({ status: 'INTERNAL', message: 'The model returned no answer.' });
    console.log(`voice-task ${contentType} → heard "${output.heard}" → ${output.tasks.length} tasks in ${Date.now() - started} ms`, usage);
    return output;
  },
);

// Lesson 5.2: a photo of your notes. Gemini 3 bills an image by its media resolution, not its pixels:
// the default is about 1,120 tokens per image (ai.google.dev/gemini-api/docs/media-resolution). Genkit 1.45 has no way
// to lower it for an input image (it only reads "resolution" back from outputs), so the browser shrinks the photo for SPEED.
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;

const PhotoSchema = z.object({
  seen: z.array(z.string().max(160)).max(20).describe('Every note you can read, word for word, one entry per note or line. Never guess a word'),
  unreadable: z.number().int().min(0).max(20).describe('How many notes you can see but cannot read for sure'),
  tasks: z.array(PlannedTaskSchema).max(10).describe('One task per note that is something to do. Skip notes that are done (crossed out or ticked)'),
});

const PhotoInputSchema = z.object({ image: z.string().min(1), contentType: z.enum(IMAGE_TYPES) });

export const photoTasks = ai.defineFlow(
  { name: 'photoTasks', inputSchema: PhotoInputSchema, outputSchema: PhotoSchema },
  async ({ image, contentType }, { abortSignal, context }) => {
    const started = Date.now();
    const { output, usage } = await ai.generate({
      model: googleAI.model(MODEL),
      system: 'You read a photo of handwritten notes (a whiteboard, sticky notes, a notebook page) and turn them into to-do tasks. ' +
        'First list every note you can read, word for word. If you cannot read a note for sure, do not guess: count it in unreadable. ' +
        'Then one task per note that is something to do. Crossed-out or ticked notes are done: no task. Never invent tasks.',
      prompt: [{ media: { url: `data:${contentType};base64,${image}`, contentType } }],
      output: { schema: PhotoSchema },
      config: { thinkingConfig: { thinkingLevel: QUICK_THINKING } },
      use: [metered(context, 'photo-tasks')],
      abortSignal,
    });
    if (!output) throw new GenkitError({ status: 'INTERNAL', message: 'The model returned no answer.' });
    console.log(`photo-tasks ${contentType} → read ${output.seen.length}, unreadable ${output.unreadable} → ${output.tasks.length} tasks in ${Date.now() - started} ms`, usage);
    return output;
  },
);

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

app.listen(3400, () => console.log(`TaskFlow AI on http://localhost:3400 (${MODEL}, quick thinking ${QUICK_THINKING})`));
