// TaskFlow MCP server (AI Lessons 4.1 + 4.2): lets AI agents (Claude, Gemini CLI, VS Code, any MCP client) read your tasks
// and, with a "propose" key (4.2), SUGGEST changes that a person approves in TaskFlow (Agents page). It never writes a task.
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
  console.error('TaskFlow MCP: set TASKFLOW_AGENT_TOKEN to an agent token (tfa_…).');
  process.exit(1);
}

const TaskSchema = z.object({
  id: z.string(),
  title: z.string(),
  notes: z.string(),
  done: z.boolean(),
});
type Task = z.infer<typeof TaskSchema>;

/** Call the task API as the token's user. Errors become plain sentences the agent can read. */
async function call<T>(path: string, body?: object): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: `Bearer ${TOKEN}`, ...(body && { 'content-type': 'application/json' }) },
    body: body && JSON.stringify(body),
  });
  if (!res.ok) {
    const { message } = (await res.json().catch(() => ({}))) as { message?: string };
    throw new Error(`TaskFlow API ${res.status}: ${message ?? res.statusText}`);
  }
  return (await res.json()) as T;
}
const get = <T,>(path: string) => call<T>(path);
const pick = ({ id, title, notes, done }: Task): Task => ({ id, title, notes, done });

// What may this key do? Ask the API once. Tools the key can't use are never offered to the model.
const scope = await get<{ scope: string }>('/auth/me').then((me) => me.scope, () => 'read');

const server = new McpServer({ name: 'taskflow', version: '4.2.0' });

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

// --- AI 4.2: write tools that only PROPOSE. The API keeps every proposal pending until a person decides. ---
const ProposalSchema = z.object({
  id: z.string(),
  action: z.enum(['add', 'done']),
  title: z.string(),
  status: z.enum(['pending', 'approved', 'rejected']),
});
type Proposal = z.infer<typeof ProposalSchema>;
const WAIT = 'Nothing changes until the user approves it in TaskFlow (Agents page). Tell the user it is waiting for approval.';
const proposed = (p: Proposal, what: string) => {
  const proposal = ProposalSchema.parse(p);
  console.error(`proposed ${p.id}: ${what}`);
  return { content: [{ type: 'text' as const, text: `Proposed ${p.id}: ${what}. ${WAIT}` }], structuredContent: { proposal } };
};
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

if (scope === 'propose') {
  server.registerTool(
    'propose_add_task',
    {
      title: 'Propose a new task',
      description: 'Suggests adding a task. The user must approve it in TaskFlow before it exists. Do not ask the user to confirm first: approving IS the confirmation.',
      inputSchema: { title: z.string().trim().min(1).max(120), notes: z.string().max(500).default('') },
      outputSchema: { proposal: ProposalSchema },
      annotations: WRITE,
    },
    async ({ title, notes }) => proposed(await call<Proposal>('/proposals', { action: 'add', title, notes }), `add "${title}"`),
  );

  server.registerTool(
    'propose_complete_task',
    {
      title: 'Propose marking a task done',
      description: 'Suggests marking one task done, by its id (like t3). The user must approve it in TaskFlow.',
      inputSchema: { id: z.string().regex(/^t\d+$/, 'A task id looks like t3') },
      outputSchema: { proposal: ProposalSchema },
      annotations: WRITE,
    },
    async ({ id }) => {
      const p = await call<Proposal>('/proposals', { action: 'done', taskId: id });
      return proposed(p, `mark "${p.title}" done`);
    },
  );

  server.registerTool(
    'get_proposal',
    {
      title: 'Check a proposal',
      description: 'Is a proposal (like p1) still pending, approved or rejected?',
      inputSchema: { id: z.string().regex(/^p\d+$/, 'A proposal id looks like p1') },
      outputSchema: { proposal: ProposalSchema },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ id }) => {
      const proposal = ProposalSchema.parse(await get<Proposal>(`/proposals/${id}`));
      return { content: [{ type: 'text', text: `${id} is ${proposal.status}.` }], structuredContent: { proposal } };
    },
  );
}

await server.connect(new StdioServerTransport());
console.error(`TaskFlow MCP server ready (${scope === 'propose' ? 'read + propose' : 'read-only'}) → ${API}`);
