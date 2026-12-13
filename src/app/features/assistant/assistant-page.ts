import { Component, computed, inject, signal, untracked } from '@angular/core';
import { HttpErrorResponse, httpResource } from '@angular/common/http';
import { TaskStore, messageOf } from '../tasks/task-store';

/** The Genkit server's answer: expressHandler wraps the flow's output in { result }. */
interface FlowResponse {
  result: string;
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
                [disabled]="answer.isLoading() || !question().trim()">Ask</button>
      </form>

      @if (answer.isLoading()) {
        <p class="text-slate-500" data-testid="ai-loading">Thinking…</p>
      } @else if (answer.error(); as error) {
        <p class="rounded border border-red-300 bg-red-50 p-3 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300"
           data-testid="ai-error">{{ errorText(error) }}</p>
      } @else if (answer.hasValue()) {
        <div class="whitespace-pre-wrap rounded border border-slate-200 p-4 dark:border-slate-800" data-testid="ai-answer">{{ answer.value().result }}</div>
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
  private readonly asked = signal<{ question: string } | null>(null);

  protected readonly answer = httpResource<FlowResponse>(() => {
    const asked = this.asked();
    if (!asked) return undefined; // nothing asked yet → no request
    // untracked: editing a task must NOT send a new (paid) AI request by itself
    const tasks = untracked(this.aiTasks);
    return { url: AI_URL, method: 'POST', body: { data: { question: asked.question, tasks } } };
  });

  protected ask(): void {
    this.asked.set({ question: this.question().trim() });
  }

  protected errorText(error: unknown): string {
    // status 0 = the browser never got an answer: server down, wrong URL or blocked by CORS
    if (error instanceof HttpErrorResponse && error.status === 0) return 'Cannot reach TaskFlow AI. Is "npm run ai" running?';
    return messageOf(error, 'TaskFlow AI could not answer. Is the AI server running?');
  }
}
