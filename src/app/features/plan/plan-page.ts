import { Component, computed, inject, linkedSignal, signal } from '@angular/core';
import { HttpErrorResponse, httpResource } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { aiErrorText } from '../../shared/ai-error';
import { TaskStore } from '../tasks/task-store';
import { DAYS, PlannedTask, notesFor, parsePlanReply, titleFor } from './plan';
import { AI } from '../../core/auth/token-store';

/** One day of the preview: the tasks for that day, each with its index in the plan (what the checkboxes track). */
interface DayGroup {
  day: string;
  items: { task: PlannedTask; title: string; i: number }[];
}

/** Lesson 2.2's pattern again: everything this page can show, as one union. */
type PlanView =
  | { kind: 'idle' }
  | { kind: 'planning' }
  | { kind: 'ready'; groups: DayGroup[]; alreadyHave: string[] }
  | { kind: 'failed'; message: string };

/** Shorter than this, there is nothing to plan: the button stays disabled (the server says 400 too). */
export const MIN_PLAN_CHARS = 10;

@Component({
  selector: 'app-plan-page',
  imports: [RouterLink],
  template: `
    <section class="space-y-4">
      <h1 class="text-2xl font-bold">Plan my week</h1>
      <p class="text-sm text-slate-500 dark:text-slate-400">
        Write your week in one sentence. TaskFlow AI turns it into tasks, and you check them before they're added.
      </p>

      <form class="space-y-2" (submit)="$event.preventDefault(); planIt()">
        <textarea #t rows="3" class="w-full rounded border border-slate-300 px-3 py-2 dark:border-slate-700 dark:bg-slate-900"
                  [value]="text()" (input)="text.set(t.value)" aria-label="Your week" data-testid="plan-text"
                  placeholder="dentist on tuesday at 4, finish the report by friday, call mom this weekend"></textarea>
        <button type="submit" class="rounded bg-indigo-600 px-4 py-2 font-medium text-white disabled:opacity-50"
                [disabled]="plan.isLoading() || text().trim().length < minChars" data-testid="plan-it">Plan it</button>
      </form>

      @let v = view();
      @let kind = v.kind;
      @switch (kind) {
        @case ('idle') {}
        @case ('planning') {
          <p class="text-slate-500" data-testid="plan-planning">✨ Planning your week…</p>
        }
        @case ('ready') {
          @if (v.alreadyHave.length) {
            <div class="rounded border border-slate-300 p-3 text-sm dark:border-slate-700" data-testid="plan-already">
              <p class="font-semibold">Already in TaskFlow, not added again:</p>
              <ul class="mt-1 list-disc pl-5 text-slate-500">
                @for (t of v.alreadyHave; track t) { <li>{{ t }}</li> }
              </ul>
            </div>
          }
          @if (v.groups.length === 0) {
            <p class="text-slate-500" data-testid="plan-nothing-new">Nothing new to add: it's all on your list.</p>
          }
          <ol class="space-y-3" data-testid="plan">
            @for (g of v.groups; track g.day) {
              <li>
                <h2 class="text-sm font-semibold uppercase tracking-wide text-indigo-600 dark:text-indigo-400">{{ g.day }}</h2>
                <ul class="mt-1 space-y-1">
                  @for (x of g.items; track x.i) {
                    <li>
                      <label class="flex items-center gap-2">
                        <input type="checkbox" [checked]="!skipped().has(x.i)" (change)="toggle(x.i)" />
                        <span data-testid="plan-title">{{ x.title }}</span>
                        @if (x.task.notes) {
                          <span class="text-sm text-slate-500">· {{ x.task.notes }}</span>
                        }
                      </label>
                    </li>
                  }
                </ul>
              </li>
            }
          </ol>
          @if (v.groups.length) {
          <button type="button" class="rounded bg-emerald-600 px-4 py-2 font-medium text-white disabled:opacity-50"
                  [disabled]="picked().length === 0 || adding()" (click)="addAll()" data-testid="plan-add">
            Add {{ picked().length }} {{ picked().length === 1 ? 'task' : 'tasks' }}
          </button>
          }
        }
        @case ('failed') {
          <p class="rounded border border-red-300 bg-red-50 p-3 text-red-700 dark:border-red-800 dark:bg-red-950 dark:text-red-300"
             data-testid="plan-error">✨ {{ v.message }}</p>
        }
        @default never;
      }

      @if (added()) {
        <p class="text-emerald-700 dark:text-emerald-400" data-testid="plan-added">
          Added {{ added() }} {{ added() === 1 ? 'task' : 'tasks' }}. <a routerLink="/tasks" class="underline">See them</a>
        </p>
      }
      @if (saveError()) {
        <p class="text-red-700 dark:text-red-300" data-testid="plan-save-error">{{ saveError() }}</p>
      }
    </section>
  `,
})
export default class PlanPage {
  private readonly store = inject(TaskStore);
  protected readonly minChars = MIN_PLAN_CHARS;

  protected readonly text = signal('');
  /** A new object on every click: the same sentence twice is still a new request. */
  private readonly request = signal<{ text: string } | undefined>(undefined);

  /**
   * Lesson 3.1: a POST as a resource. undefined = idle. parse() checks the answer's shape before anyone reads it.
   * Lesson 3.2: the interceptor adds the token here too: the AI server reads your open tasks with it.
   */
  protected readonly plan = httpResource(
    () => {
      const data = this.request();
      return data ? { url: `${AI}/plan-week`, method: 'POST', body: { data } } : undefined;
    },
    { parse: parsePlanReply },
  );

  /** Unchecked tasks. A new plan starts with everything checked again. */
  protected readonly skipped = linkedSignal({ source: () => this.plan.value(), computation: () => new Set<number>() });

  protected readonly view = computed<PlanView>(() => {
    if (this.plan.isLoading()) return { kind: 'planning' };
    const error = this.plan.error();
    if (error) return { kind: 'failed', message: aiErrorText(error) };
    const plan = this.plan.value();
    if (!plan) return { kind: 'idle' };
    const groups = DAYS.map((day) => ({
      day,
      items: plan.tasks.map((task, i) => ({ task, title: titleFor(task, plan), i })).filter((x) => x.task.day === day),
    })).filter((g) => g.items.length > 0);
    return { kind: 'ready', groups, alreadyHave: plan.alreadyHave };
  });

  /** The tasks that will be added, in the plan's order, with their index. */
  protected readonly picked = computed(() => {
    const plan = this.plan.hasValue() ? this.plan.value() : undefined;
    return plan ? plan.tasks.map((task, i) => ({ task, title: titleFor(task, plan), i })).filter((x) => !this.skipped().has(x.i)) : [];
  });

  protected readonly adding = signal(false);
  protected readonly added = signal(0);
  protected readonly saveError = signal('');

  protected planIt(): void {
    this.added.set(0);
    this.saveError.set('');
    this.request.set({ text: this.text().trim() });
  }

  protected toggle(i: number): void {
    this.skipped.update((s) => {
      const next = new Set(s);
      if (!next.delete(i)) next.add(i);
      return next;
    });
  }

  /** One POST per task, in order: the task server gives each one its id. */
  protected async addAll(): Promise<void> {
    const items = this.picked();
    this.adding.set(true);
    let saved = 0;
    let current = '';
    try {
      for (const { task, title, i } of items) {
        current = title;
        await this.store.add(title, notesFor(task));
        saved++;
        this.skipped.update((s) => new Set(s).add(i)); // saved: a retry must not add it twice
      }
      this.added.set(saved);
      this.request.set(undefined); // back to idle: the plan is now real tasks
      this.text.set('');
    } catch (e) {
      // a 409 has words for people ("You already have this task."): show them, with the task they are about
      const reason = e instanceof HttpErrorResponse && typeof e.error?.message === 'string'
        ? `"${current}": ${e.error.message}` : 'The task server did not answer: try again.';
      this.saveError.set(`Saved ${saved} of ${items.length} tasks. ${reason}`);
    } finally {
      this.adding.set(false);
    }
  }
}
