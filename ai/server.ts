// TaskFlow AI server (Lesson 1.1): one Genkit flow behind Express.
//   npm run ai  → http://localhost:3400/ai/summarize
// The Gemini key is read from .env (GEMINI_API_KEY). It never reaches the browser.
import express from 'express';
import { genkit, z } from 'genkit';
import { googleAI } from '@genkit-ai/google-genai';
import { expressHandler } from '@genkit-ai/express';

if (!process.env.GEMINI_API_KEY) {
  console.error('GEMINI_API_KEY is missing. Copy .env.example to .env and paste your key from https://aistudio.google.com/apikey');
  process.exit(1); // fail fast: better a red terminal now than a 400 in front of a user later
}

const ai = genkit({ plugins: [googleAI()] });

// Limits = cost control: every character we send to Gemini is paid for as input tokens.
const TaskSchema = z.object({ title: z.string().max(200), notes: z.string().max(300), done: z.boolean() });

export const summarizeTasks = ai.defineFlow(
  {
    name: 'summarizeTasks',
    inputSchema: z.object({ tasks: z.array(TaskSchema).max(100), question: z.string().min(1).max(500) }),
    outputSchema: z.string(),
  },
  async ({ tasks, question }) => {
    const list = tasks.map((t) => `- [${t.done ? 'x' : ' '}] ${t.title}${t.notes ? ` (${t.notes})` : ''}`).join('\n');
    console.log(`prompt: ${tasks.length} tasks, ${list.length} characters`);
    const response = await ai.generate({
      model: googleAI.model('gemini-3.8-flash'),
      system: 'You are TaskFlow AI, a friendly assistant inside a task manager. Answer in at most 5 short bullet points. Only use the tasks you are given.',
      prompt: `My tasks ([x] = done):\n${list}\n\n${question}`,
    });
    console.log('usage', response.usage);
    return response.text;
  },
);

const app = express();
app.use(express.json());
app.post('/ai/summarize', expressHandler(summarizeTasks));
app.listen(3400, () => console.log('TaskFlow AI on http://localhost:3400'));
