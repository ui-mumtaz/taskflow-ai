// TaskFlow MCP server (AI Lesson 4.1): lets AI agents (Claude, Gemini CLI, VS Code, any MCP client) READ your tasks.
//   npx tsx mcp/server.mts        (an MCP client starts it for you and talks over stdin/stdout)
// It calls the task API with a read-only agent token (TASKFLOW_AGENT_TOKEN), never your password,
// so even a confused agent cannot change or delete anything: the API answers 403 to every write.
// stdout belongs to the MCP protocol: log to stderr (console.error), never console.log.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const API = process.env.TASKS_API ?? 'http://localhost:3000/api';
const TOKEN = process.env.TASKFLOW_AGENT_TOKEN;
if (!TOKEN?.startsWith('tfa_')) {
  console.error('TaskFlow MCP: set TASKFLOW_AGENT_TOKEN to a read-only agent token (tfa_…).');
  process.exit(1);
}

const TaskSchema = z.object({
  id: z.string(),
  title: z.string(),
  notes: z.string(),
  done: z.boolean(),
});
type Task = z.infer<typeof TaskSchema>;

/** GET from the task API as the token's user. Errors become plain sentences the agent can read. */
async function get<T>(path: string): Promise<T> {
  const res = await fetch(`${API}${path}`, { headers: { authorization: `Bearer ${TOKEN}` } });
  if (!res.ok) {
    const { message } = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(`TaskFlow API ${res.status}: ${message ?? res.statusText}`);
  }
  return (await res.json()) as T;
}
const pick = ({ id, title, notes, done }: Task): Task => ({ id, title, notes, done });

const server = new McpServer({ name: 'taskflow', version: '4.1.0' });

server.registerTool(
  'list_tasks',
  {
    title: 'List tasks',
    description: "Lists the user's TaskFlow tasks: id, title, notes and done. status picks open (default), done or all.",
    inputSchema: { status: z.enum(['open', 'done', 'all']).default('open') },
    outputSchema: { tasks: z.array(TaskSchema) },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ status }) => {
    const all = await get<Task[]>('/tasks');
    const tasks = all.filter((t) => status === 'all' || t.done === (status === 'done')).map(pick);
    console.error(`list_tasks(${status}): ${tasks.length} of ${all.length}`);
    return { content: [{ type: 'text', text: JSON.stringify(tasks) }], structuredContent: { tasks } };
  },
);

server.registerTool(
  'get_task',
  {
    title: 'Get one task',
    description: 'Gets one TaskFlow task by its id (like t3), with its full notes.',
    inputSchema: { id: z.string().regex(/^t\d+$/, 'A task id looks like t3') },
    outputSchema: { task: TaskSchema },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  async ({ id }) => {
    const task = pick(await get<Task>(`/tasks/${id}`));
    console.error(`get_task(${id}): ${task.title}`);
    return { content: [{ type: 'text', text: JSON.stringify(task) }], structuredContent: { task } };
  },
);

await server.connect(new StdioServerTransport());
console.error(`TaskFlow MCP server ready (read-only) → ${API}`);
