import { Component, ResourceStreamItem, computed, inject, resource, signal, untracked } from '@angular/core';
import { streamFlow } from 'genkit/beta/client';
import { MarkdownPipe } from '../../shared/markdown.pipe';
import { TaskStore } from '../tasks/task-store';
import { AuthService } from '../../core/auth/auth.service';
import { AI } from '../../core/auth/token-store';

const QUESTION = 'Which ONE open task should I do first? Answer in one short sentence and name the task in bold.';

/**
 * Lesson 2.1: a small AI card on the Tasks page. The AI is an extra here: the task list must keep working
 * when this card fails. The Tasks page wraps it in @boundary.
 */
@Component({
  selector: 'app-ai-focus-card',
  imports: [MarkdownPipe],
  template: `
    <aside class="mt-4 rounded-md border border-indigo-200 bg-indigo-50 px-4 py-3 dark:border-indigo-900 dark:bg-indigo-950" data-testid="ai-focus">
      <p class="text-xs font-semibold uppercase tracking-wide text-indigo-700 dark:text-indigo-300">✨ AI focus</p>
      @if (!asked()) {
        <button type="button" class="mt-1 text-sm text-indigo-700 underline dark:text-indigo-300" (click)="asked.set(at())"
                [disabled]="!openTasks().length">What should I do first?</button>
      } @else if (!focus.value()) {
        <p class="mt-1 text-sm text-slate-500" data-testid="ai-focus-loading">Thinking…</p>
      } @else {
        <!-- value() THROWS when the resource is in its error state: @boundary on the Tasks page catches it -->
        <p class="mt-1 text-sm [&_strong]:font-semibold" data-testid="ai-focus-text" [innerHTML]="focus.value() | markdown"></p>
      }
    </aside>
  `,
})
export class AiFocusCard {
  private readonly store = inject(TaskStore);
  private readonly auth = inject(AuthService);
  protected readonly openTasks = computed(() =>
    this.store.tasks().filter((t) => !t.done).slice(0, 100)
      .map(({ title, notes, done }) => ({ title, notes: notes.slice(0, 300), done })),
  );
  /** Nothing is sent until the user clicks: every request costs tokens and counts against the daily limit. */
  protected readonly asked = signal<number | undefined>(undefined);
  protected at(): number { return Date.now(); }

  protected readonly focus = resource({
    params: () => this.asked(),
    stream: async ({ abortSignal }) => {
      const state = signal<ResourceStreamItem<string>>({ value: '' });
      const input = { question: QUESTION, tasks: untracked(this.openTasks) };
      const headers = await this.auth.authHeaders(); // Lesson 6.1: the server meters every user now
      const run = streamFlow<string, string>({ url: `${AI}/summarize`, input, headers, abortSignal });
      (async () => {
        try {
          let text = '';
          for await (const chunk of run.stream) state.set({ value: (text += chunk) });
          state.set({ value: await run.output });
        } catch (error) {
          if (!abortSignal.aborted) state.set({ error: error as Error });
        }
      })();
      return state;
    },
  });
}
