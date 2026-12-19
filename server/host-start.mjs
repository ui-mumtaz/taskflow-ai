// AI 6.3: one start command for a host with ONE public port (Render's free web service).
//   The API serves the built app, /api and /healthz on $PORT, and passes /ai/... to the Genkit server,
//   which listens only on 127.0.0.1:3400. If either process dies, the other is stopped and we exit:
//   the host sees a failed service and restarts it.
import { spawn } from 'node:child_process';

const PORT = process.env.PORT ?? '3000';
const AI_PORT = process.env.AI_PORT ?? '3400';
const children = [];

function run(name, args, env) {
  const child = spawn(process.execPath, args, { stdio: 'inherit', env: { ...process.env, ...env } });
  child.on('exit', (code, signal) => {
    console.error(`${name} stopped (${signal ?? code}), stopping everything`);
    for (const c of children) if (c !== child) c.kill();
    process.exit(code || 1);
  });
  children.push(child);
}

run('ai', ['--import', 'tsx', 'ai/server.ts'], { AI_PORT, AI_HOST: '127.0.0.1', TASKS_API: `http://127.0.0.1:${PORT}/api` });
run('api', ['server/api.mjs', '--app', 'dist/task-manager/browser'], { PORT, AI_UPSTREAM: `http://127.0.0.1:${AI_PORT}` });

for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { for (const c of children) c.kill(sig); process.exit(0); });
