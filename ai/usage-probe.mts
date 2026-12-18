// Lesson 6.1: measure before you build. npx tsx --env-file-if-exists=.env ai/usage-probe.mts
// 1. A tool loop makes two model calls. What does `usage` report, and what does a middleware see?
// 2. Gemini's implicit cache needs 4,096 input tokens. Does the same big prompt, sent twice, come back cached?
import { genkit, z } from 'genkit';
import { googleAI } from '@genkit-ai/google-genai';
import type { ModelMiddleware } from 'genkit/model';

const ai = genkit({ plugins: [googleAI()] });
const MODEL = process.env.GEMINI_MODEL ?? 'gemini-3.8-flash';
const THINKING = MODEL.startsWith('gemini-3.5') ? 'MINIMAL' : 'LOW';

const seen: object[] = [];
const meter: ModelMiddleware = async (req, next) => {
  const res = await next(req);
  seen.push(res.usage ?? {});
  return res;
};

const listOpenTasks = ai.defineTool(
  { name: 'listOpenTasks', description: "Lists the user's open tasks (titles only). Call it before planning.", inputSchema: z.object({}), outputSchema: z.array(z.string()) },
  async () => ['Book a dentist appointment', 'Pay rent', 'Go to the gym'],
);

const step = process.argv[2] ?? 'all';

if (step === 'all' || step === 'loop') {
  const started = Date.now();
  const r = await ai.generate({
    model: googleAI.model(MODEL),
    system: 'You turn plans into tasks. First call listOpenTasks. Never plan a task the user already has.',
    prompt: 'This week: pay rent, call mum on Saturday, and book the dentist.',
    tools: [listOpenTasks],
    maxTurns: 2,
    output: { schema: z.object({ tasks: z.array(z.string()) }) },
    config: { thinkingConfig: { thinkingLevel: THINKING } },
    use: [meter],
  });
  console.log(`loop: ${MODEL}, ${Date.now() - started} ms, answer ${JSON.stringify(r.output)}`);
  console.log('  response.usage           ', JSON.stringify(r.usage));
  seen.forEach((u, i) => console.log(`  middleware call ${i + 1}       `, JSON.stringify(u)));
}

if (step === 'all' || step === 'cache') {
  // 100 tasks with notes, like a full TaskFlow list (the app's own caps: 100 tasks, 300-character notes)
  const tasks = Array.from({ length: 100 }, (_, i) =>
    `- [ ] Task ${i + 1}: follow up on item ${i + 1} (notes: ${'details about the meeting, the people, the place and the deadline. '.repeat(3)})`).join('\n');
  for (const n of [1, 2]) {
    const started = Date.now();
    const r = await ai.generate({
      model: googleAI.model(MODEL),
      system: 'You are TaskFlow AI. Answer in one short sentence.',
      prompt: `My tasks:\n${tasks}\n\nHow many tasks do I have?`,
      config: { thinkingConfig: { thinkingLevel: THINKING } },
    });
    console.log(`cache run ${n}: ${Date.now() - started} ms, "${r.text.trim()}"`, JSON.stringify(r.usage));
  }
}
