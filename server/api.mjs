// TaskFlow API: a tiny local server for Lessons 19.5 + 19.6 (no dependencies).
//   npm run api        → http://localhost:3000/api/tasks
// Data lives in server/tasks.db.json (created from tasks.seed.json).
// Every answer waits API_DELAY ms (default 600) so loading states are visible.
// 19.6: /api/tasks needs "Authorization: Bearer <access token>"; each user sees only their own tasks.
//   POST /api/auth/login {username, password} → {accessToken, refreshToken}
//   POST /api/auth/refresh {refreshToken}     → a NEW pair (the old refresh token stops working)
//   GET  /api/auth/me                         → {id, username, name}
// Access tokens live TOKEN_SECONDS (default 300). POST /api/dev/expire ends every access token now.
// AI 4.1: agent tokens for MCP servers and other agents. Logged in, POST /api/auth/agent-tokens {scope: "read"}
//   → {agentToken: "tfa_…"} ONCE. Long-lived, revocable (DELETE /api/auth/agent-tokens), and a "read" token can only GET.
//   Only a SHA-256 hash is stored (server/agent-tokens.json, git-ignored), like a password.
// 19.8: node server/api.mjs --app dist/task-manager/browser → ALSO serves the built app on the same port:
//   /api/... → the API, a real file → that file, any other path (/board, /tasks/t2) → index.html.
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, copyFileSync, statSync } from 'node:fs';

const PORT = Number(process.env.PORT ?? 3000);
const DELAY = Number(process.env.API_DELAY ?? 600);
const SEED = new URL('./tasks.seed.json', import.meta.url);
const DB = new URL('./tasks.db.json', import.meta.url);
const USERS = JSON.parse(readFileSync(new URL('./users.json', import.meta.url), 'utf8'));
const TOKEN_SECONDS = Number(process.env.TOKEN_SECONDS ?? 300);
const SECRET = 'taskflow-dev-secret';
const appArg = process.argv.indexOf('--app');
const APP = appArg > 0 ? resolve(process.argv[appArg + 1]) : null; // the built app, or null (API only)
const DEV = !APP; // the dev switches below exist ONLY for npm run api, never next to the built app
const corsArg = process.argv.indexOf('--cors');
const CORS = corsArg > 0 ? process.argv[corsArg + 1] : null; // the ONE other origin allowed to call us, e.g. the hosting site

if (!existsSync(DB)) { try { copyFileSync(SEED, DB); } catch { /* read-only: we read the seed below */ } }
let tasks = JSON.parse(readFileSync(existsSync(DB) ? DB : SEED, 'utf8'));
let failNext = 0; // dev switch: make the next write(s) fail with 500
let memoryOnly = false; // true on a read-only file system (a Vercel Function): the changes live only in this instance's memory
const save = () => {
  if (memoryOnly) return;
  try { writeFileSync(DB, JSON.stringify(tasks, null, 2)); }
  catch (e) {
    if (e.code !== 'EROFS') throw e;
    memoryOnly = true;
    console.warn('Read-only file system: tasks are kept in memory only. A real app needs a database.');
  }
};
const nextId = () => 't' + (Math.max(0, ...tasks.map((t) => Number(t.id.slice(1)) || 0)) + 1);
const taken = (list, title, exceptId) =>
  list.some((t) => t.id !== exceptId && t.title.toLowerCase() === title.trim().toLowerCase());

// --- tokens: a real JWT shape (header.payload.signature), signed with HMAC-SHA256 ---
const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url');
const sign = (data) => createHmac('sha256', SECRET).update(data).digest('base64url');
let generation = 1; // dev switch: /api/dev/expire bumps it, so every access token issued before is expired
const refreshTokens = new Map(); // refresh token → user id (one use each)

function issue(user) {
  const now = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: user.id, username: user.username, gen: generation, iat: now, exp: now + TOKEN_SECONDS })}`;
  const refreshToken = randomUUID();
  refreshTokens.set(refreshToken, user.id);
  return { accessToken: `${body}.${sign(body)}`, refreshToken };
}

// --- agent tokens (AI 4.1): random, long-lived, stored as a hash, scoped ---
const AGENTS = new URL('./agent-tokens.json', import.meta.url);
let agentTokens = existsSync(AGENTS) ? JSON.parse(readFileSync(AGENTS, 'utf8')) : []; // [{hash, userId, scope, createdAt}]
const saveAgents = () => { try { writeFileSync(AGENTS, JSON.stringify(agentTokens, null, 2)); } catch { /* read-only: memory only */ } };
const hashOf = (token) => createHash('sha256').update(token).digest('hex');

/** The user behind "Authorization: Bearer …" (with .scope: 'all' for a login, 'read' for a read-only agent token), or null. */
function userOf(req) {
  const [kind, token] = (req.headers.authorization ?? '').split(' ');
  if (kind !== 'Bearer' || !token) return null;
  if (token.startsWith('tfa_')) {
    const found = agentTokens.find((a) => a.hash === hashOf(token));
    const user = found && USERS.find((u) => u.id === found.userId);
    return user ? { ...user, scope: found.scope, agent: true } : null;
  }
  const [h, p, sig] = token.split('.');
  if (!sig || sign(`${h}.${p}`) !== sig) return null;
  const { sub, gen, exp } = JSON.parse(Buffer.from(p, 'base64url').toString());
  if (exp * 1000 <= Date.now() || gen !== generation) return null;
  const user = USERS.find((u) => u.id === sub);
  return user ? { ...user, scope: 'all', agent: false } : null;
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(body === undefined ? '' : JSON.stringify(body));
}

async function readBody(req) {
  let raw = '';
  for await (const chunk of req) raw += chunk;
  return raw ? JSON.parse(raw) : {};
}

/** One request in, one response out: used by our own server below AND by the Vercel Function in api/. */
export async function handle(req, res) {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const [, api, resource, id] = url.pathname.split('/');
  console.log(req.method, url.pathname);
  if (CORS && req.headers.origin === CORS) {
    res.setHeader('Access-Control-Allow-Origin', CORS);
    res.setHeader('Vary', 'Origin');
    if (req.method === 'OPTIONS') { // the preflight: may this origin send these headers and methods?
      res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Max-Age': '600' });
      return res.end();
    }
  }
  if (api !== 'api') return APP ? serveApp(url.pathname, res) : send(res, 404, { message: 'Not found' });
  await new Promise((r) => setTimeout(r, DELAY));

  // --- dev helpers (used in the lesson to show error handling) ---
  if (resource === 'dev' && !DEV) return send(res, 404, { message: 'Not found' });
  if (resource === 'dev' && id === 'fail-next') { failNext = Number(url.searchParams.get('count') ?? 1); return send(res, 200, { failNext }); }
  if (resource === 'dev' && id === 'reset') { copyFileSync(SEED, DB); tasks = JSON.parse(readFileSync(DB, 'utf8')); failNext = 0; generation++; refreshTokens.clear(); return send(res, 200, { reset: true }); }
  if (resource === 'dev' && id === 'expire') { generation++; return send(res, 200, { expired: true }); }

  // --- auth ---
  if (resource === 'auth') {
    try {
      if (req.method === 'POST' && id === 'login') {
        const { username = '', password = '' } = await readBody(req);
        const user = USERS.find((u) => u.username === username.trim().toLowerCase() && u.password === password);
        return user ? send(res, 200, issue(user)) : send(res, 401, { message: 'Wrong username or password.' });
      }
      if (req.method === 'POST' && id === 'refresh') {
        const { refreshToken = '' } = await readBody(req);
        const userId = refreshTokens.get(refreshToken);
        if (!userId) return send(res, 401, { message: 'Please log in again.' });
        refreshTokens.delete(refreshToken); // rotation: each refresh token works once
        return send(res, 200, issue(USERS.find((u) => u.id === userId)));
      }
      if (id === 'agent-tokens' && (req.method === 'POST' || req.method === 'DELETE')) {
        const user = userOf(req);
        if (!user) return send(res, 401, { message: 'Please log in.' });
        if (user.agent) return send(res, 403, { message: 'An agent token cannot manage agent tokens.' });
        if (req.method === 'DELETE') {
          const before = agentTokens.length;
          agentTokens = agentTokens.filter((a) => a.userId !== user.id); saveAgents();
          return send(res, 200, { revoked: before - agentTokens.length });
        }
        const { scope = 'read' } = await readBody(req);
        if (scope !== 'read') return send(res, 400, { message: 'Only read-only agent tokens exist so far.' });
        const agentToken = 'tfa_' + randomBytes(24).toString('base64url');
        agentTokens.push({ hash: hashOf(agentToken), userId: user.id, scope, createdAt: Date.now() }); saveAgents();
        return send(res, 201, { agentToken, scope }); // shown ONCE: we only keep the hash
      }
      if (req.method === 'GET' && id === 'me') {
        const user = userOf(req);
        return user ? send(res, 200, { id: user.id, username: user.username, name: user.name }) : send(res, 401, { message: 'Please log in.' });
      }
    } catch {
      return send(res, 400, { message: 'Bad JSON' });
    }
    return send(res, 404, { message: 'Not found' });
  }

  if (resource !== 'tasks') return send(res, 404, { message: 'Not found' });
  const user = userOf(req);
  if (!user) return send(res, 401, { message: (req.headers.authorization ?? '').includes('tfa_') ? 'Unknown or revoked agent token.' : 'Please log in.' });
  if (user.scope === 'read' && req.method !== 'GET') return send(res, 403, { message: 'This agent token can only read.' });
  const mine = tasks.filter((t) => t.owner === user.id);

  if (req.method !== 'GET' && failNext > 0) { failNext--; return send(res, 500, { message: 'The server could not save that.' }); }

  try {
    if (req.method === 'GET' && !id) return send(res, 200, mine.map(({ owner, ...t }) => t));
    if (req.method === 'GET') { const t = mine.find((x) => x.id === id); if (!t) return send(res, 404, { message: 'No such task' }); const { owner, ...rest } = t; return send(res, 200, rest); }
    if (req.method === 'POST' && !id) {
      const { title = '', notes = '' } = await readBody(req);
      if (!title.trim()) return send(res, 400, { message: 'A task needs a title.' });
      if (taken(mine, title)) return send(res, 409, { message: 'You already have this task.' });
      const task = { id: nextId(), title: title.trim(), notes: notes.trim(), done: false, createdAt: Date.now() };
      tasks.push({ ...task, owner: user.id }); save();
      return send(res, 201, task);
    }
    const i = tasks.findIndex((x) => x.id === id && x.owner === user.id);
    if (i < 0) return send(res, 404, { message: 'No such task' });
    if (req.method === 'PATCH') {
      const patch = await readBody(req);
      if (patch.title !== undefined && taken(mine, patch.title, id)) return send(res, 409, { message: 'You already have this task.' });
      const t = tasks[i];
      tasks[i] = { ...t, ...('title' in patch && { title: String(patch.title).trim() }), ...('notes' in patch && { notes: String(patch.notes).trim() }), ...('done' in patch && { done: !!patch.done }) };
      save();
      const { owner, ...rest } = tasks[i];
      return send(res, 200, rest);
    }
    if (req.method === 'DELETE') { tasks.splice(i, 1); save(); return send(res, 204); }
    return send(res, 405, { message: 'Method not allowed' });
  } catch (e) {
    if (e instanceof SyntaxError) return send(res, 400, { message: 'Bad JSON' });
    console.error(e); // anything else is OUR bug: log it, answer 500, never blame the request
    return send(res, 500, { message: 'The server could not save that.' });
  }
}

// --- the built app (only with --app) ---
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.ico': 'image/x-icon',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.txt': 'text/plain', '.woff2': 'font/woff2' };

function serveApp(pathname, res) {
  const file = resolve(join(APP, decodeURIComponent(pathname)));
  if (file !== APP && !file.startsWith(APP + sep)) return send(res, 403, { message: 'Forbidden' });
  const isFile = existsSync(file) && statSync(file).isFile();
  // A missing FILE (it has an extension) is a real 404. A missing PAGE (/board) is the app's job: send index.html.
  if (!isFile && extname(pathname)) return send(res, 404, { message: 'Not found' });
  const target = isFile ? file : join(APP, 'index.html');
  const hashed = /-[A-Za-z0-9_]{8}\.(js|css)$/.test(target); // main-E57AIMSQ.js: a new build gets a new name
  res.writeHead(200, {
    'Content-Type': TYPES[extname(target)] ?? 'application/octet-stream',
    'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  res.end(readFileSync(target));
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href; // node server/api.mjs, not an import
if (isMain) createServer(handle).listen(PORT, () => console.log(`TaskFlow API on http://localhost:${PORT}/api (delay ${DELAY} ms, tokens ${TOKEN_SECONDS} s)` + (APP ? ` + the app from ${APP}` : '')));
