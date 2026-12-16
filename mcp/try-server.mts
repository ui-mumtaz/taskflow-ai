// AI 4.1: talk to our MCP server the way an agent does: start it, list its tools, call them.
//   npm run api   (in another terminal), then: npx tsx --env-file-if-exists=.env mcp/try-server.mts
// Needs TASKFLOW_AGENT_TOKEN (a read-only agent token) in the environment or in .env.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const transport = new StdioClientTransport({
  command: process.execPath, // node
  args: ['--import', 'tsx', 'mcp/server.mts'],
  env: { ...(process.env as Record<string, string>) },
  stderr: 'inherit', // the server's console.error lines show up here
});
const client = new Client({ name: 'try-taskflow', version: '1.0.0' });

const t0 = performance.now();
await client.connect(transport);
const ms = () => `${Math.round(performance.now() - t0)} ms`;
type Result = Awaited<ReturnType<typeof client.callTool>>;
/** What the agent gets back: the structured answer, or the error text (isError: true). */
const show = (r: Result) =>
  r.isError ? `isError=true: ${(r.content as { text: string }[])[0].text}` : JSON.stringify(r.structuredContent);
console.log(`connected to ${client.getServerVersion()?.name} ${client.getServerVersion()?.version} after ${ms()}`);

const { tools } = await client.listTools();
for (const t of tools) console.log(`tool ${t.name}: readOnly=${t.annotations?.readOnlyHint} · ${t.description}`);

const open = await client.callTool({ name: 'list_tasks', arguments: {} });
console.log(`list_tasks {} → ${show(open)} (${ms()})`);

const one = await client.callTool({ name: 'get_task', arguments: { id: 't2' } });
console.log(`get_task {id: "t2"} → ${show(one)}`);

const bad = await client.callTool({ name: 'get_task', arguments: { id: 'DROP TABLE' } });
console.log(`get_task {id: "DROP TABLE"} → ${show(bad)}`);

const missing = await client.callTool({ name: 'get_task', arguments: { id: 't999' } });
console.log(`get_task {id: "t999"} → ${show(missing)}`);

await client.close();
