# TaskFlow AI

**Build AI-Powered Angular 22 Apps: Make TaskFlow Intelligent.** The code for the free YouTube playlist by
[AI Learning Stack](https://www.youtube.com/@AILearningStack).

TaskFlow is the task manager we built in the [Angular 22 – Zero to Advanced course](https://github.com/ui-mumtaz/angular-22-full-course):
standalone components, signals, login, a drag-and-drop board, dark mode and tests.
In this playlist we make it **intelligent**: an AI assistant that streams answers, plans your week from one sentence,
talks to AI agents through our own MCP server, understands your voice, and ships to production.

⭐ If this helps you, star the repo, and share your own fork in the video comments.

## Goal

One real app, upgraded live, with production patterns: streaming, error resilience, cost control, evals and deployment.
No toy demos.

## Tech stack

| Layer | What we use |
|---|---|
| UI | Angular 22 (standalone, signals, `httpResource`, built-in control flow, OnPush by default), Tailwind CSS 4 |
| AI backend | [Genkit](https://genkit.dev) 1.45 + `@genkit-ai/google-genai`, Express 5 (`@genkit-ai/express`), TypeScript via `tsx` |
| Model | Gemini API (`gemini-3.8-flash`) |
| Data API | TaskFlow's local API (`server/api.mjs`, no dependencies) |
| Later modules | a custom MCP server (Node/TypeScript), WebMCP (experimental), deployment |

## Run it

You need Node.js 22 or newer and a free Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey).

```bash
npm install
cp .env.example .env      # then paste your key after GEMINI_API_KEY=
```

Three terminals:

```bash
npm run api     # TaskFlow API  → http://localhost:3000/api
npm run ai      # TaskFlow AI   → http://localhost:3400/ai/summarize (Genkit + Gemini)
npm start       # Angular app   → http://localhost:4200 (/api and /ai go through proxy.conf.json)
```

Log in as **ana / taskflow-ana**, then open **AI Assistant**.

> 🔐 Your API key lives only in `.env` on the server. `.env` is git-ignored: never commit it, never put it in Angular code.

### Let AI agents read your tasks (MCP, Lesson 4.1)

1. With `npm run api` and `npm start` running, open **Agents** and click **Create a read-only key**.
2. Paste it into `.env` as `TASKFLOW_AGENT_TOKEN=` (it is shown once; the server keeps only its hash).
3. `npm run mcp:try` lists the tools and calls them; `npm run ask -- "What is still open for Thursday?"` lets Gemini use them.

Any MCP client can start it: the command is `npx tsx mcp/server.mts` in this folder, with `TASKFLOW_AGENT_TOKEN` in its environment. `ai/ask.mts` is a working example (Genkit's `createMcpClient`); it passes the server ONLY that token.

### Let AI agents suggest changes you approve (Lesson 4.2)

1. On **Agents**, click **Create a propose key** and put it in `.env` as `TASKFLOW_AGENT_TOKEN=`.
2. `npm run mcp:propose` (no AI) or `npm run ask -- "Add a task: buy a birthday gift for Sam"` (Gemini).
3. Back on **Agents**, the change waits under **Waiting for your approval**: **Approve** makes it real, **Reject** drops it.

### Speak a task (Lesson 5.1)

1. `npm run api`, `npm run ai` and `npm start`, then log in and open **Tasks**.
2. Click **🎤 Speak a task**, allow the microphone, say *"Remind me to call the bank on Friday about my new card"*, click **Stop**.
3. TaskFlow shows what Gemini heard and the tasks in it. Nothing is added until you click **Add**.

The browser records (at most 30 s), then the app turns the recording into 16 kHz mono WAV and sends it to `POST /ai/voice-task` as raw bytes. Gemini hears it directly: no separate speech-to-text service. (Why WAV: Gemini never answered Chrome's own WebM file, but answered the same audio in another container. See `src/app/features/voice/wav.ts`.) The server waits 60 s at most (`VOICE_TIMEOUT_MS`). On `gemini-3.8-flash` the quick calls use `thinkingLevel: LOW` (it refuses `MINIMAL`); set `GEMINI_QUICK_THINKING` to override.

### Read your notes from a photo (Lesson 5.2)

1. `npm run api`, `npm run ai` and `npm start`, then log in and open **Tasks**.
2. Click **📷 Photo of your notes** (on a phone it opens the camera) and pick a photo of a whiteboard or sticky notes.
3. TaskFlow shows every note Gemini read, how many it **couldn't** read (it never guesses), and one task per open note. Crossed-out notes get no task. Nothing is added until you click **Add**.

The browser shrinks the photo first (canvas, longest side 1,600 px, JPEG): a 4 MB phone photo goes up as about 120 kB. The server takes 2 MB at most. Shrinking saves upload time, **not tokens**: on Gemini 3 an image costs about the same whatever its size (measured: 1,064 tokens for 1,600 px and for 480 px), because the price follows the media resolution setting.

### Let an AI agent in your browser use TaskFlow: WebMCP (Lesson 5.3, experimental)

WebMCP lets a **page** offer tools to an AI agent in the browser: no server, no key. The agent acts as you, in your logged-in tab, and only through the tools the page registers. TaskFlow's Tasks page offers three, with Angular 22's `declareExperimentalWebMcpTool`:

| Tool | What it does |
|---|---|
| `list_tasks` | Read-only. Your tasks as JSON (marked `untrustedContentHint`: titles are data, not instructions) |
| `propose_add_task` | Shows a request on the page and **waits for your click**: Approve adds the task, No changes nothing |
| `propose_complete_task` | The same, to mark one open task done |

1. Turn WebMCP on in Chrome: `chrome://flags/#enable-webmcp-testing` → **Enabled**, relaunch (tested in Chrome 159).
2. `npm run api`, `npm start`, log in and open **Tasks**. The tools exist only while the Tasks page is open and the list is loaded; leave the page and they are gone.
3. Call them with Chrome's **Model Context Tool Inspector** extension, or with our tiny Gemini agent (`ai/webmcp-agent.mts`), which does what the extension does: `getTools()`, Gemini picks, `executeTool()` in the page:

```bash
# Chrome with the flag on, and a debugging port for the agent (its own profile)
chrome --remote-debugging-port=9222 --user-data-dir=%TEMP%\webmcp-chrome
npx tsx --env-file-if-exists=.env ai/webmcp-agent.mts "Add calling my mum for Saturday afternoon"
```

Chrome passes whatever the agent sends (we sent `title: 42`): the page checks every input itself.

### What does TaskFlow AI cost? Usage, a daily allowance and a cache (Lesson 6.1)

Every Gemini call is metered on the AI server, per user and per day (UTC): tokens (thinking included, it's billed as output) and dollars at Google's published price (`ai/meter.ts`, `PRICES`; gemini-3.8-flash: $0.75 per 1M input, $3.75 per 1M output, read 2026-12-18). The Assistant page shows today's numbers (`GET /ai/usage`).

- **A daily allowance** per user, checked right **before** the model call (a refusal costs nothing, and a cached answer is still served: it costs nothing either): `AI_DAILY_TOKENS=50000` in `.env`. Over it, the AI routes answer 429 in our own words.
- **An answer cache**: the same title draft (an hour) or the same question about the same tasks (ten minutes) is answered from memory, 0 tokens. "Plan my week" is never cached: it reads your tasks through a tool.
- **Every AI route needs a login now.** `/ai/summarize` and `/ai/suggest-title` used to answer anyone who could reach port 3400.

The meter is a Genkit **model middleware** (`use: [...]`), because a tool loop makes several model calls and the answer's `usage` reports only the last one. `npx tsx --env-file-if-exists=.env ai/usage-probe.mts` shows both; `npx tsx ai/meter.test.ts` tests the meter without a key.

### Did a new prompt or model make it worse? Evals (Lesson 6.2)

`npm run eval` runs the real flows (no server needed) on a fixed set of inputs (`ai/evals/cases.ts`: 8 title drafts, 5 "Plan my week" sentences) and scores every answer:

- **Code checks** (`ai/evals/checks.ts`) for every rule code can check: one line, 60 characters, no quotes or Markdown, the words the draft must keep; for a plan: how many new tasks, each on the right day, what you already have, and nothing an injected task asked for. Tested without a key: `npx tsx ai/evals/checks.test.ts`.
- **A judge** for meaning (`ai/evals/judge.ts`; another model, `EVAL_JUDGE_MODEL`, default `gemini-3.5-flash-lite`, or `openai/gpt-5.4-mini` with `OPENAI_API_KEY` through `@genkit-ai/compat-oai`): does the title start with a verb, and is it still the same task?
- "Plan my week" reads its open tasks from a **fake task API** the runner starts, so each case decides what you already have.

```bash
npm run eval -- --save ai/evals/baseline.json       # keep a run as the bar
npm run eval -- --baseline ai/evals/baseline.json   # compare: exit code 1 if any check got worse
npm run eval -- --only titles · --case safari · --repeat 3 · --no-judge
```

One run is 18 app requests (a plan makes 2: the tool round and the answer) plus 8 for the judge. The free tier allows 20 requests a day **per model**, so the judge runs on another model. A daily-quota error stops the run, and a partial run is never saved as a baseline. Failed tries count too: on a busy day, 503 retries can use up the 20 before the run finishes (measured: 7 answers + 12 failed tries + 1 check request = 20). `ai/evals/titles-3.6.json` is a saved run of the 8 title cases on gemini-3.6-flash.

### Deploy it: Render's free plan, with the eval as a gate (Lesson 6.3)

`render.yaml` describes ONE free web service. `node server/host-start.mjs` starts the API on Render's `$PORT` (it serves the built app, `/api` and `/healthz`) and the Genkit server on `127.0.0.1:3400`; the API passes `/ai/...` to it, streamed answers included. Same origin, so no CORS.

1. Fork this repo. On render.com: **New → Blueprint**, pick your fork. Render reads `render.yaml` and asks for two secrets:
   - `GEMINI_API_KEY`: your key from aistudio.google.com.
   - `TASKFLOW_USERS`: your own users, e.g. `[{"id":"u1","username":"you","password":"a long password","name":"You"}]`. The demo passwords in `server/users.json` are public, so a deployed app never uses them.
2. In your fork on GitHub: **Settings → Secrets and variables → Actions → New repository secret** `GEMINI_API_KEY` (for the eval job).
3. Push. `.github/workflows/ci.yml` runs the tests, the eval's checks and the build on every push; the eval itself only when `ai/flows.ts` or `ai/evals/` changed (the free tier allows 20 requests a day). Render deploys only after the checks pass (`autoDeployTrigger: checksPass`). An eval that gets worse (exit 1) or can't finish (exit 2) stops the deploy.

On the free plan the service sleeps after 15 idle minutes (the first request then takes about a minute) and its files reset, so tasks go back to the seed. `TOKEN_SECRET` is generated by Render; `AI_DAILY_TOKENS` is 20,000 per user per day.

**The app on GitHub Pages** (https://ui-mumtaz.github.io/taskflow-ai/): `.github/workflows/pages.yml` builds `--configuration production,pages` after the checks pass and publishes it. Pages serves only files, so that build calls the Render service by its full address (`src/environments/environment.pages.ts`, or the repository variable `BACKEND_URL`), and the service allows that one origin (`CORS_ORIGIN`). In your fork: Settings → Pages → Source: GitHub Actions.

Try the production setup locally: `npx ng build`, then `PORT=8080 node --env-file-if-exists=.env server/host-start.mjs` and open http://localhost:8080.

## Code along: one tag per lesson

Each lesson ends with a tag, so you can compare your code at any point:

```bash
git checkout lesson-1.1
```

## The playlist

| Module | Topic |
|---|---|
| 1 | AI-Native Angular 22 Architecture: streaming AI responses with resources & signals |
| 2 | Resilient AI UIs: `@boundary` (developer preview), exhaustive `@switch`, `debounced()` (experimental) |
| 3 | Genkit + Gemini: "Plan my week" with structured JSON output & tool calling |
| 4 | Build a custom MCP server (Node/TypeScript) |
| 5 | Voice, multimodal & WebMCP (experimental) |
| 6 | Production AI: cost control, caching, eval testing & deployment |

| Lesson | Tag | What you build |
|---|---|---|
| 1.1 | `lesson-1.1` | Why AI-native, the architecture, this repo, a lazy `/assistant` route, a Genkit server, the first Gemini call, and four real errors fixed (CORS, missing key, wrong model name, too much data) |
| 1.2 | `lesson-1.2` | Streaming: Genkit `sendChunk` + `generateStream`, Angular `resource({ stream })` with `streamFlow`, a thinking timer, a Stop button that really stops Gemini (own SSE route), tests with a fake stream |
| 1.3 | `lesson-1.3` | Gemini's Markdown rendered safely (`marked` + a pure pipe + Angular's `[innerHTML]` sanitizer), a chat history with signals (last 10 messages sent), Stop keeps the partial answer, real 429/503 status codes, `GEMINI_MODEL` |
| 2.1 | `lesson-2.1` | An AI focus card on the Tasks page that can fail without taking anything else down: `@boundary` with conditional `@error (when …)` blocks and `$reset()`, `@defer (on idle)` so the AI code loads after the task list, readable AI error messages (`shared/ai-error.ts`), `ErrorHandler.onViewError` logging |
| 2.2 | `lesson-2.2` | One `AiView` union for the assistant's answer area, rendered with `@switch` + `@default never;` (the `@let kind = v.kind` pattern), `AiFailure` kinds with `satisfies never` switches, and a new busy state (503): a 30 s countdown with Ask disabled |
| 2.3 | `lesson-2.3` | AI title suggestions while you type: `debounced()` (experimental) waits for a pause, `resource({ params: ({ chain }) => … })` waits with it, a new draft aborts the old request, 3+ words only, "Use it" fills the title. A second, cheap Genkit flow (`/ai/suggest-title`, thinking MINIMAL) |
| 3.1 | `lesson-3.1` | "Plan my week": one sentence in, checked tasks out. Genkit `output: { schema }` (Zod, `.describe()`, a day enum) forces Gemini into the shape (`/ai/plan-week`). The browser checks it again: `httpResource` POST + `parse` with `zod/mini` (namespace import: 22 kB instead of 433 kB). A wrong shape becomes the new `bad-answer` error kind. Preview grouped by day, untick, Add: repeated titles get their day, a 409 shows the server's words |
| 3.2 | `lesson-3.2` | Tool calling: before it plans, Gemini calls `listOpenTasks` (a Genkit `defineTool`, read-only, titles only) and puts what you already have in `alreadyHave`. The tool calls the task API with the USER's token (Genkit `context`); the interceptor now sends it to `/ai` too, and the route checks `/api/auth/me` before any model call (401 → refresh → retry). `maxTurns: 2`. The model ignored the tool in 1 of 3 real runs, so `dropKnown` (ai/plan-check.ts) moves exact copies in code: `npx tsx ai/plan-check.test.ts` |
| 4.1 | `lesson-4.1` | Your own MCP server (`mcp/server.mts`, official TypeScript SDK, stdio): `list_tasks` + `get_task`, both `readOnlyHint`, Zod input and output schemas. It never sees your password: the task API now issues **agent tokens** (`tfa_…`, Agents page), stored as a SHA-256 hash, read-only (every write → 403), revocable. `npm run mcp:try` talks to it like an agent does; `npm run ask -- "What is still open for Thursday?"` lets Gemini use it through Genkit's MCP client. stdout belongs to the protocol: log with `console.error` |
| 4.2 | `lesson-4.2` | Agents that **propose**, people that approve. A new `propose` key (Agents page) lets the MCP server offer 3 more tools: `propose_add_task`, `propose_complete_task`, `get_proposal`. They never write: `POST /api/proposals` stores a pending change, and only YOU (logged in, never an agent) approve or reject it on the Agents page. Agents still get 403 on every write to `/api/tasks`. The server asks `/api/auth/me` for the key's scope and never offers tools the key can't use. `npm run mcp:propose` tries them without an AI |
| 5.1 | `lesson-5.1` | **Speak a task.** A 🎤 button on Tasks records a voice note with `MediaRecorder` (behind an injectable `VoiceRecorder`, so tests use a fake microphone), turns it into 16 kHz WAV with Web Audio (Gemini never answered Chrome's own WebM), sends the Blob as raw bytes to `POST /ai/voice-task`, and Gemini hears it: what it heard plus the tasks in it, as structured output. You add each task with a click. 30 s cap, 1 MB server limit, a 60 s deadline (504) and a new `slow` AI failure kind. Its own lazy chunk (`@defer`). Fix: `gemini-3.8-flash` refuses `MINIMAL` thinking, so the title helper and Plan my week use `LOW` there too |
| 5.2 | `lesson-5.2` | **Read your notes from a photo.** A 📷 button on Tasks (`<input type=file accept=image/* capture>`): the browser shrinks the photo to 1,600 px with a canvas (behind an injectable `PhotoShrinker`), sends it as raw bytes to `POST /ai/photo-tasks`, and Gemini returns what it read, how many notes it couldn't read, and the tasks. Add each with a click. The voice and photo routes now share one `mediaRoute` (type, size, login, 60 s deadline, errors); a 413 shows the server's own words. Fix: Gemini sometimes put the day in both fields ("Thursday · Thursday"); `notesFor` now drops notes that only repeat the day |
| 5.3 | `lesson-5.3` | **WebMCP: an AI agent in your browser, and you approve.** The Tasks page registers `list_tasks`, `propose_add_task` and `propose_complete_task` with Angular's `declareExperimentalWebMcpTool` (unregistered on destroy via an `AbortSignal`, and only once the list is loaded). A propose tool waits for your Approve or No on the page (an `AgentInbox` of signals, 2-minute limit, cancelled if the agent gives up), checks its input with zod/mini, and tells the agent what really happened (`markDone` is pessimistic). A Gemini agent (`ai/webmcp-agent.mts`) reads the page's tools over the DevTools protocol, like Chrome's inspector extension |
| 6.1 | `lesson-6.1` | **Cost control.** A Genkit model middleware meters every model call per user (tokens, thinking included, and dollars at the published price): `usage` on an answer covers only the LAST call of a tool loop (measured: 124 of 210 tokens). A daily allowance checked before the call (429 in our own words), an answer cache for titles and summaries (0 tokens, 0.6 s instead of minutes), a login on every AI route, and `GET /ai/usage` on the Assistant page. `DecimalPipe` cost 6.43 kB of main: `toLocaleString` instead |
| 6.2 | `lesson-6.2` | **Evals: did a new prompt or model make it worse?** The flows move to `ai/flows.ts` so `npm run eval` can call them directly. 8 title drafts and 5 Plan my week cases (a fake task API per case, two prompt-injection cases), code checks with their own tests, a judge on another model for meaning (Gemini, or OpenAI with `EVAL_JUDGE_MODEL`), `--save` a run as the bar and `--baseline` to compare check by check (exit 0/1/2). A friendlier prompt broke 6 of 8 titles (Markdown stars, a lost verb). The judge found a bug in 6.1's meter: every call was priced at the app's model |

📺 Playlist: [AI Learning Stack on YouTube](https://www.youtube.com/@AILearningStack)
