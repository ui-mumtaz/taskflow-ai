import { Component, DestroyRef, ResourceStreamItem, computed, inject, resource, signal, untracked } from '@angular/core';
import { streamFlow } from 'genkit/beta/client';
import { TaskStore } from '../tasks/task-store';

/** One streamed answer: the text so far, and whether the stream has finished. */
interface Answer {
  text: string;
  done: boolean;
}

const AI_URL = '/ai/summarize'; // same origin: proxy.conf.json sends /ai to the Genkit server

@Component({
  selector: 'app-assistant-page',
  template: `
    <section class="space-y-4">
      <h1 class="text-2xl font-bold">TaskFlow AI</h1>
      <p class="text-sm text-slate-500 dark:text-slate-400" data-testid="ai-count">
        {{ aiTasks().length }} open tasks will be sent to the AI.
      </p>

      <form class="flex gap-2" (submit)="$event.preventDefault(); ask()">
        <input #q class="flex-1 rounded border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
               [value]="question()" (input)="question.set(q.value)" aria-label="Your question" />
        <button type="submit" class="rounded bg-indigo-600 px-4 py-2 font-medium text-white disabled:opacity-50"
                [disabled]="streaming() || !question().trim()">Ask</button>
        @if (streaming()) {
          <button type="button" class="rounded border border-slate-300 px-4 py-2 dark:border-slate-700" (click)="stop()">Stop</button>
        }
      </form>

      @if (answer.error(); as error) {
        <p class="rounded border border-red-300 bg-red-50 p-3 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300"
           data-testid="ai-error">{{ errorText(error) }}</p>
      } @else if (answer.hasValue()) {
        @let a = answer.value();
        @if (!a.text) {
          <p class="text-slate-500" data-testid="ai-loading">Thinking… {{ waited() }} s</p>
        } @else {
          <div class="whitespace-pre-wrap rounded border border-slate-200 p-4 dark:border-slate-800" data-testid="ai-answer">{{ a.text }}@if (!a.done) {<span class="animate-pulse">▍</span>}</div>
        }
      }
    </section>
  `,
})
export default class AssistantPage {
  protected readonly store = inject(TaskStore);
  protected readonly question = signal('What should I focus on today?');
  /** Only what the AI needs: open tasks, short notes, at most 100 (the server's limit). */
  protected readonly aiTasks = computed(() =>
    this.store.tasks().filter((t) => !t.done).slice(0, 100)
      .map(({ title, notes, done }) => ({ title, notes: notes.slice(0, 300), done })),
  );
  /** A NEW object on every click, so asking the same question twice still sends a request. */
  private readonly asked = signal<{ question: string; at: number } | undefined>(undefined);

  protected readonly answer = resource({
    params: () => this.asked(), // undefined → idle, no request
    stream: async ({ params, abortSignal }) => {
      const state = signal<ResourceStreamItem<Answer>>({ value: { text: '', done: false } });
      // untracked: editing a task must NOT start a new (paid) AI request by itself
      const input = { question: params.question, tasks: untracked(this.aiTasks) };
      const run = streamFlow<string, string>({ url: AI_URL, input, abortSignal });
      (async () => {
        try {
          let text = '';
          for await (const chunk of run.stream) {
            text += chunk;
            state.set({ value: { text, done: false } }); // every chunk → a new value → the view updates
          }
          state.set({ value: { text: await run.output, done: true } });
        } catch (error) {
          if (!abortSignal.aborted) state.set({ error: error as Error }); // aborted = a newer question replaced this one
        }
      })();
      return state;
    },
  });

  protected readonly streaming = computed(() => this.answer.hasValue() && !this.answer.value().done);

  /** Seconds since Ask, ticking once a second while we wait for the first chunk. */
  private readonly now = signal(Date.now());
  protected readonly waited = computed(() => Math.max(0, Math.round((this.now() - (this.asked()?.at ?? this.now())) / 1000)));

  constructor() {
    const timer = setInterval(() => this.now.set(Date.now()), 1000);
    inject(DestroyRef).onDestroy(() => clearInterval(timer));
  }

  protected ask(): void {
    this.asked.set({ question: this.question().trim(), at: Date.now() });
  }

  /** No params → the resource aborts the running stream and goes back to idle. */
  protected stop(): void {
    this.asked.set(undefined);
  }

  /** streamFlow errors are plain Errors: "Server returned: 502: …" before the stream, "STATUS: message" during it. */
  protected errorText(error: Error): string {
    const http = /^Server returned: (\d+): ([\s\S]*)$/.exec(error.message);
    if (error instanceof TypeError || http?.[1] === '502') return 'Cannot reach TaskFlow AI. Is "npm run ai" running?';
    if (http) {
      try { return JSON.parse(http[2]).error.message; } catch { /* not our JSON error body */ }
    }
    return error.message.split('\n')[0] || 'TaskFlow AI could not answer.';
  }
}
