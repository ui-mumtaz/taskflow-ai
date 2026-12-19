import { Component, DestroyRef, ResourceStreamItem, computed, inject, resource, signal, untracked } from '@angular/core';
import { streamFlow } from 'genkit/beta/client';
import { MarkdownPipe } from '../../shared/markdown.pipe';
import { aiErrorText, aiFailure } from '../../shared/ai-error';
import { TaskStore } from '../tasks/task-store';
import { AuthService } from '../../core/auth/auth.service';
import { AiUsage } from './ai-usage';
import { AI } from '../../core/auth/token-store';

/** One streamed answer: the text so far, and whether the stream has finished. */
interface Answer {
  text: string;
  done: boolean;
}

/** One line of the chat (Lesson 1.3). 'model' is Gemini's name for the AI's side. */
interface ChatMessage {
  role: 'user' | 'model';
  text: string;
}

/** Lesson 2.2: everything the answer area can show, as ONE union type. Each kind carries only the data it needs. */
type AiView =
  | { kind: 'idle' } // nothing asked, or the answer moved into the chat
  | { kind: 'waiting'; seconds: number } // asked, no chunk yet
  | { kind: 'streaming'; text: string } // chunks are arriving
  | { kind: 'failed'; message: string } // the request failed: words for people (aiErrorText)
  | { kind: 'busy'; retryIn: number }; // 503: Ask stays disabled, counting down

/** Send at most the last 10 messages (5 questions + 5 answers): every one of them is paid for again as input tokens. */
const HISTORY_LIMIT = 10;

/** Markdown has no classes, and Tailwind's reset removes list bullets: style the tags from the outside. */
const MD = '[&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-1 [&_p]:my-2 [&_strong]:font-semibold '
  + '[&_code]:rounded [&_code]:bg-slate-100 [&_code]:px-1 dark:[&_code]:bg-slate-800';

/** After a 503, wait this long before the next (paid) try. */
const BUSY_WAIT_MS = 30_000;

const AI_URL = `${AI}/summarize`; // '/ai': proxy.conf.json sends it to the Genkit server · AI 6.3: a full address on Pages

@Component({
  selector: 'app-assistant-page',
  imports: [MarkdownPipe, AiUsage],
  template: `
    <section class="space-y-4">
      <h1 class="text-2xl font-bold">TaskFlow AI</h1>
      <p class="text-sm text-slate-500 dark:text-slate-400" data-testid="ai-count">
        {{ aiTasks().length }} open tasks will be sent to the AI.
      </p>
      <!-- Lesson 6.1: what today's questions cost. Asked again after every finished answer -->
      <app-ai-usage [refresh]="answers()" />

      <form class="flex gap-2" (submit)="$event.preventDefault(); ask()">
        <input #q class="flex-1 rounded border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
               [value]="question()" (input)="question.set(q.value)" aria-label="Your question" />
        <button type="submit" class="rounded bg-indigo-600 px-4 py-2 font-medium text-white disabled:opacity-50"
                [disabled]="!canAsk(view()) || !question().trim()">Ask</button>
        @if (streaming()) {
          <button type="button" class="rounded border border-slate-300 px-4 py-2 dark:border-slate-700" (click)="stop()">Stop</button>
        }
      </form>

      <ol class="space-y-3" data-testid="chat">
        @for (m of messages(); track $index) {
          @if (m.role === 'user') {
            <li class="ml-auto w-fit max-w-[80%] rounded-lg bg-indigo-600 px-3 py-2 text-white" data-testid="msg-user">{{ m.text }}</li>
          } @else {
            <li class="rounded-lg border border-slate-200 px-4 py-2 dark:border-slate-800 {{ md }}" data-testid="msg-model" [innerHTML]="m.text | markdown"></li>
          }
        }
      </ol>

      <!-- Lesson 2.2: one state, one @switch. @default never = the compiler checks that every kind has a @case -->
      @let v = view();
      @let kind = v.kind;
      @switch (kind) {
        @case ('idle') {}
        @case ('waiting') {
          <p class="text-slate-500" data-testid="ai-loading">Thinking… {{ v.seconds }} s</p>
        }
        @case ('streaming') {
          <!-- the cursor goes INTO the Markdown, so it sits at the end of the last line, not under it -->
          <div class="rounded-lg border border-slate-200 px-4 py-2 dark:border-slate-800 {{ md }}" data-testid="ai-answer" [innerHTML]="v.text + '▍' | markdown"></div>
        }
        @case ('failed') {
          <p class="rounded border border-red-300 bg-red-50 p-3 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300"
             data-testid="ai-error">{{ v.message }}</p>
        }
        @case ('busy') {
          <p class="rounded border border-amber-300 bg-amber-50 p-3 text-amber-800 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-300"
             data-testid="ai-busy">The AI model is busy right now. Ask again in {{ v.retryIn }} s.</p>
        }
        @default never;
      }

      @if (messages().length) {
        <button type="button" class="text-sm text-slate-500 underline" (click)="clear()">Clear chat</button>
      }
    </section>
  `,
})
export default class AssistantPage {
  protected readonly store = inject(TaskStore);
  private readonly auth = inject(AuthService);
  protected readonly question = signal('What should I focus on today?');
  /** Only what the AI needs: open tasks, short notes, at most 100 (the server's limit). */
  protected readonly aiTasks = computed(() =>
    this.store.tasks().filter((t) => !t.done).slice(0, 100)
      .map(({ title, notes, done }) => ({ title, notes: notes.slice(0, 300), done })),
  );
  /** The conversation so far: questions and finished answers. */
  protected readonly messages = signal<ChatMessage[]>([]);
  /** Lesson 6.1: finished answers. The usage line asks again after each one, not when a question is sent. */
  protected readonly answers = computed(() => this.messages().filter((m) => m.role === 'model').length);
  protected readonly md = MD;
  /** A NEW object on every click, so asking the same question twice still sends a request. */
  private readonly asked = signal<{ question: string; history: ChatMessage[]; at: number } | undefined>(undefined);

  protected readonly answer = resource({
    params: () => this.asked(), // undefined → idle, no request
    stream: async ({ params, abortSignal }) => {
      const state = signal<ResourceStreamItem<Answer>>({ value: { text: '', done: false } });
      // untracked: editing a task must NOT start a new (paid) AI request by itself
      const input = { question: params.question, tasks: untracked(this.aiTasks), history: params.history };
      const headers = await this.auth.authHeaders(); // Lesson 6.1: the server meters every user now
      const run = streamFlow<string, string>({ url: AI_URL, input, headers, abortSignal });
      (async () => {
        try {
          let text = '';
          for await (const chunk of run.stream) {
            text += chunk;
            state.set({ value: { text, done: false } }); // every chunk → a new value → the view updates
          }
          const final = await run.output;
          this.messages.update((m) => [...m, { role: 'model', text: final }]); // the answer joins the history
          state.set({ value: { text: final, done: true } });
        } catch (error) {
          if (abortSignal.aborted) return; // aborted = a newer question replaced this one
          this.failedAt.set(Date.now());
          this.now.set(Date.now()); // the countdown starts at 30, not 31
          state.set({ error: error as Error });
          if (!this.question()) this.question.set(params.question); // give the question back: one click on Ask to retry
        }
      })();
      return state;
    },
  });

  protected readonly streaming = computed(() => this.answer.hasValue() && !this.answer.value().done);

  /** The answer resource + the clock → one AiView. The template only switches on view().kind. */
  protected readonly view = computed<AiView>(() => {
    const error = this.answer.error();
    if (error) {
      if (aiFailure(error).kind === 'busy') {
        const retryIn = Math.ceil((this.failedAt() + BUSY_WAIT_MS - this.now()) / 1000);
        return retryIn > 0 ? { kind: 'busy', retryIn } : { kind: 'failed', message: 'The AI model was busy. You can ask again now.' };
      }
      return { kind: 'failed', message: aiErrorText(error) };
    }
    if (!this.answer.hasValue()) return { kind: 'idle' };
    const a = this.answer.value();
    if (a.done) return { kind: 'idle' };
    return a.text ? { kind: 'streaming', text: a.text } : { kind: 'waiting', seconds: this.waited() };
  });

  /** May the user send a question now? A switch over every kind: forget one and the build fails. */
  protected canAsk(view: AiView): boolean {
    switch (view.kind) {
      case 'idle':
      case 'failed':
        return true;
      case 'waiting':
      case 'streaming':
      case 'busy':
        return false;
      default:
        return view satisfies never;
    }
  }

  /** When the last request failed: the busy countdown starts here. */
  private readonly failedAt = signal(0);

  /** Seconds since Ask, ticking once a second while we wait for the first chunk. */
  private readonly now = signal(Date.now());
  protected readonly waited = computed(() => Math.max(0, Math.round((this.now() - (this.asked()?.at ?? this.now())) / 1000)));

  constructor() {
    const timer = setInterval(() => this.now.set(Date.now()), 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  protected ask(): void {
    const question = this.question().trim();
    // the history must alternate user, model, user, model: drop a question that never got an answer (an error)
    const earlier = this.messages().at(-1)?.role === 'user' ? this.messages().slice(0, -1) : this.messages();
    this.messages.set([...earlier, { role: 'user', text: question }]);
    this.asked.set({ question, history: earlier.slice(-HISTORY_LIMIT), at: Date.now() });
    this.question.set('');
  }

  /** No params → the resource aborts the running stream and goes back to idle. What you already saw stays in the chat. */
  protected stop(): void {
    const partial = this.answer.hasValue() ? this.answer.value().text : '';
    if (partial) this.messages.update((m) => [...m, { role: 'model', text: `${partial}\n\n*(stopped)*` }]);
    this.asked.set(undefined);
  }

  protected clear(): void {
    this.asked.set(undefined);
    this.messages.set([]);
  }
}
