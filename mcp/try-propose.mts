// AI 4.2: try the write tools without an AI. With a "propose" key the server offers 3 more tools;
// every one only SUGGESTS a change. Approve or reject it in TaskFlow (Agents page).
//   npm run api   (another terminal), then: npx tsx --env-file-if-exists=.env mcp/try-propose.mts
// Needs TASKFLOW_AGENT_TOKEN: a "propose" agent token.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const client = new Client({ name: 'try-propose', version: '1.0.0' });
await client.connect(new StdioClientTransport({
  command: process.execPath,
  args: ['--import', 'tsx', 'mcp/server.mts'],
  env: { ...(process.env as Record<string, string>) },
  stderr: 'inherit',
}));

type Result = Awaited<ReturnType<typeof client.callTool>>;
const show = (r: Result) =>
  r.isError ? `isError=true: ${(r.content as { text: string }[])[0].text}` : (r.content as { text: string }[])[0].text;
const call = async (name: string, args: Record<string, unknown>) =>
  console.log(`${name} ${JSON.stringify(args)} → ${show(await client.callTool({ name, arguments: args }))}`);

const { tools } = await client.listTools();
for (const t of tools) console.log(`tool ${t.name}: readOnly=${t.annotations?.readOnlyHint} destructive=${t.annotations?.destructiveHint ?? '-'}`);

await call('propose_add_task', { title: 'Renew my passport', notes: 'Friday' });
await call('propose_add_task', { title: 'renew my passport' }); // the same task again
await call('propose_add_task', { title: 'Pay rent' }); // already a task
await call('propose_complete_task', { id: 't13' });
await call('propose_complete_task', { id: 't1' }); // already done
await call('get_proposal', { id: 'p1' });

await client.close();
