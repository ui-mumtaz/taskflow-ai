// TaskFlow AI server (Lessons 1.1–3.1): a streaming Genkit flow behind Express, with chat history, a title helper,
// and "Plan my week": one sentence in, a checked list of tasks out.
//   npm run ai  → http://localhost:3400/ai/summarize · /ai/suggest-title · /ai/plan-week
// The Gemini key is read from .env (GEMINI_API_KEY). It never reaches the browser.
import express from 'express';
import { GenkitError, genkit, z } from 'genkit';
import { googleAI } from '@genkit-ai/google-genai';

if (!process.env.GEMINI_API_KEY) {
  console.error('GEMINI_API_KEY is missing. Copy .env.example to .env and paste your key from https://aistudio.google.com/apikey');
  process.exit(1); // fail fast: better a red terminal now than a 400 in front of a user later
}

const ai = genkit({ plugins: [googleAI()] });

// Lesson 1.3: the free tier allows 20 requests per day PER MODEL. GEMINI_MODEL switches models without a code change.
const MODEL = process.env.GEMINI_MODEL ?? 'gemini-3.8-flash';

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
  async ({ tasks, question, history }, { sendChunk, abortSignal }) => {
    const list = tasks.map((t) => `- [${t.done ? 'x' : ' '}] ${t.title}${t.notes ? ` (${t.notes})` : ''}`).join('\n');
    console.log(`prompt: ${tasks.length} tasks, ${list.length} characters, ${history.length} history messages`);
    const started = Date.now();
    const { stream, response } = ai.generateStream({
      model: googleAI.model(MODEL),
      system: 'You are TaskFlow AI, a friendly assistant inside a task manager. Answer in Markdown, in at most 5 short bullet points. Only use the tasks you are given.',
      messages: history.map((m) => ({ role: m.role, content: [{ text: m.text }] })), // the conversation so far
      prompt: `My tasks ([x] = done):\n${list}\n\n${question}`,
      config: { thinkingConfig: { thinkingLevel: 'LOW' } }, // a summary needs no deep reasoning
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
  async ({ draft }, { abortSignal }) => {
    const started = Date.now();
    const { text, usage } = await ai.generate({
      model: googleAI.model(MODEL),
      system: 'You rewrite rough to-do notes into ONE clear, actionable task title. Start with a verb. At most 60 characters. Plain text only: no quotes, no Markdown, no full stop.',
      prompt: draft,
      // a 4-word title needs no reasoning: LOW spent 183 thinking tokens (and 40 s) on "Fix Safari login bug"
      config: { thinkingConfig: { thinkingLevel: 'MINIMAL' } },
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

const PlanSchema = z.object({ tasks: z.array(PlannedTaskSchema).min(1).max(8) });

const PlanInputSchema = z.object({ text: z.string().trim().min(10).max(500) });

export const planWeek = ai.defineFlow(
  { name: 'planWeek', inputSchema: PlanInputSchema, outputSchema: PlanSchema },
  async ({ text }, { abortSignal }) => {
    const started = Date.now();
    const { output, usage } = await ai.generate({
      model: googleAI.model(MODEL),
      system: 'You turn a person\'s plans for the week into separate tasks. One task per thing to do. Never invent tasks.',
      prompt: text,
      output: { schema: PlanSchema },
      config: { thinkingConfig: { thinkingLevel: 'MINIMAL' } },
      abortSignal,
    });
    if (!output) throw new GenkitError({ status: 'INTERNAL', message: 'The model returned no plan.' });
    console.log(`plan-week: ${output.tasks.length} tasks in ${Date.now() - started} ms`, usage);
    return output;
  },
);

// Lesson 1.3: pass Gemini's real problem on. A rate limit is a 429, not "our server crashed" (500).
const HTTP_STATUS: Record<string, number> = { INVALID_ARGUMENT: 400, RESOURCE_EXHAUSTED: 429, UNAVAILABLE: 503 };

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
  try {
    const { stream, output } = summarizeTasks.stream(input.data, { abortSignal: abort.signal });
    for await (const chunk of stream) { start(); send({ message: chunk }); }
    const result = await output;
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
  console.log(`suggest-title #${n}: "${input.data.draft}"`);
  try {
    res.json({ result: await suggestTitle(input.data, { abortSignal: abort.signal }) });
  } catch (e) {
    if (abort.signal.aborted) return;
    const status = e instanceof GenkitError ? e.status : 'INTERNAL';
    res.status(HTTP_STATUS[status] ?? 500).json({ error: { status, message: e instanceof Error ? e.message : String(e) } });
  }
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
  try {
    res.json({ result: await planWeek(input.data, { abortSignal: abort.signal }) });
  } catch (e) {
    if (abort.signal.aborted) return;
    const status = e instanceof GenkitError ? e.status : 'INTERNAL';
    res.status(HTTP_STATUS[status] ?? 500).json({ error: { status, message: e instanceof Error ? e.message : String(e) } });
  }
});

app.listen(3400, () => console.log(`TaskFlow AI on http://localhost:3400 (${MODEL})`));
