// AI 4.1 + 4.2: a tiny agent. Gemini answers questions about your tasks with the TaskFlow MCP server's tools,
// and (with a "propose" key, 4.2) suggests changes that you approve in TaskFlow.
//   npm run api   (another terminal), then:
//   npx tsx --env-file-if-exists=.env ai/ask.mts "What is still open for Thursday?"
// .env: GEMINI_API_KEY (the agent's) and TASKFLOW_AGENT_TOKEN (the MCP server's: "read" or "propose").
import { googleAI } from '@genkit-ai/google-genai';
import { createMcpClient } from '@genkit-ai/mcp';
import { genkit } from 'genkit';

const MODEL = process.env.GEMINI_MODEL ?? 'gemini-3.8-flash';
const question = process.argv[2] ?? 'What is still open?';

const ai = genkit({ plugins: [googleAI()] });
const taskflow = createMcpClient({
  name: 'taskflow', // tools become taskflow/list_tasks, taskflow/get_task, …
  mcpServer: {
    command: process.execPath, // node
    args: ['--import', 'tsx', 'mcp/server.mts'],
    // The MCP server gets ONLY its agent token. Not the Gemini key, not the rest of our environment.
    env: { TASKFLOW_AGENT_TOKEN: process.env.TASKFLOW_AGENT_TOKEN ?? '', TASKS_API: process.env.TASKS_API ?? 'http://localhost:3000/api' },
    stderr: 'inherit',
  },
});

await taskflow.ready();
const tools = await taskflow.getActiveTools(ai);
console.log(`tools: ${tools.map((t) => t.__action.name).join(', ')}`);

const t0 = performance.now();
const { text, usage, messages } = await ai.generate({
  model: googleAI.model(MODEL),
  system: "You help with the user's TaskFlow tasks. Use the tools; never guess a task or an id. " +
    'To change anything, use a propose tool if you have one: it waits for the user to approve it in TaskFlow, so say so. ' +
    'If you have no tool for a change, say you cannot make it. Answer in at most 4 short lines.',
  prompt: question,
  tools,
  maxTurns: 4,
  config: { thinkingConfig: { thinkingLevel: 'LOW' } },
});
const calls = messages.flatMap((m) => m.content).filter((p) => p.toolRequest).map((p) => `${p.toolRequest!.name}(${JSON.stringify(p.toolRequest!.input ?? {})})`);
console.log(`calls: ${calls.join(', ') || 'none'}`);
console.log(`answer (${MODEL}, ${Math.round(performance.now() - t0)} ms, ${usage.inputTokens} in / ${usage.outputTokens} out):\n${text}`);
await taskflow.disable();
