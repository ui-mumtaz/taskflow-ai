// TaskFlow AI server (Lessons 1.1–1.2): one streaming Genkit flow behind Express.
//   npm run ai  → http://localhost:3400/ai/summarize
// The Gemini key is read from .env (GEMINI_API_KEY). It never reaches the browser.
import express from 'express';
import { GenkitError, genkit, z } from 'genkit';
import { googleAI } from '@genkit-ai/google-genai';

if (!process.env.GEMINI_API_KEY) {
  console.error('GEMINI_API_KEY is missing. Copy .env.example to .env and paste your key from https://aistudio.google.com/apikey');
  process.exit(1); // fail fast: better a red terminal now than a 400 in front of a user later
}

const ai = genkit({ plugins: [googleAI()] });

// Limits = cost control: every character we send to Gemini is paid for as input tokens.
const TaskSchema = z.object({ title: z.string().max(200), notes: z.string().max(300), done: z.boolean() });

const InputSchema = z.object({ tasks: z.array(TaskSchema).max(100), question: z.string().min(1).max(500) });

export const summarizeTasks = ai.defineFlow(
  {
    name: 'summarizeTasks',
    inputSchema: InputSchema,
    outputSchema: z.string(),
    streamSchema: z.string(), // each chunk is a piece of the answer's text
  },
  async ({ tasks, question }, { sendChunk, abortSignal }) => {
    const list = tasks.map((t) => `- [${t.done ? 'x' : ' '}] ${t.title}${t.notes ? ` (${t.notes})` : ''}`).join('\n');
    console.log(`prompt: ${tasks.length} tasks, ${list.length} characters`);
    const started = Date.now();
    const { stream, response } = ai.generateStream({
      model: googleAI.model('gemini-3.8-flash'),
      system: 'You are TaskFlow AI, a friendly assistant inside a task manager. Answer in at most 5 short bullet points. Only use the tasks you are given.',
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
    if (!res.headersSent) { res.status(status === 'INVALID_ARGUMENT' ? 400 : 500).json({ error: { status, message } }); return; }
    send({ error: { status, message } }); // the stream already started: report the error as an event
  }
  res.end();
});

app.listen(3400, () => console.log('TaskFlow AI on http://localhost:3400'));
