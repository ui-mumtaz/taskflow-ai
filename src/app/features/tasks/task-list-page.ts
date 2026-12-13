import { Component, computed, inject, input, signal } from '@angular/core';
import { FormField, FormRoot, form } from '@angular/forms/signals';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { TaskStore, messageOf } from './task-store';
import { TaskItem } from './task-item';
import { titleRules } from './task-rules';

export type TaskFilter = 'all' | 'open' | 'done';
const FILTERS: TaskFilter[] = ['all', 'open', 'done'];

@Component({
  selector: 'app-task-list-page',
  imports: [RouterLink, RouterLinkActive, TaskItem, FormField, FormRoot],
  template: `
    <h1 class="text-2xl font-bold">Tasks</h1>
    <p class="mt-1 text-sm text-slate-600 dark:text-slate-400" data-testid="counts">
      {{ store.openCount() }} open · {{ store.doneCount() }} done · {{ store.total() }} total
    </p>

    <form class="mt-4" [formRoot]="addForm" data-testid="add-form">
      <div class="flex gap-2">
        <input [formField]="addForm.title" class="flex-1 rounded-md bg-transparent border border-slate-300 dark:border-slate-700 px-3 py-2" placeholder="What needs doing?" />
        <button class="rounded-md bg-indigo-600 px-4 py-2 font-medium text-white disabled:opacity-50" [disabled]="addForm().submitting()">
          {{ addForm().submitting() ? 'Adding…' : 'Add' }}
        </button>
      </div>
      @if (addForm.title().touched()) {
        @for (e of addForm.title().errors(); track e.kind) {
          <p class="mt-1 text-sm text-rose-600" data-testid="title-error">{{ e.message }}</p>
        }
      }
    </form>

    <nav class="mt-4 flex gap-2 text-sm" data-testid="filters">
      @for (f of filters; track f) {
        <a routerLink="/tasks" [queryParams]="{ filter: f === 'all' ? null : f }"
           routerLinkActive="bg-indigo-600 text-white" [routerLinkActiveOptions]="{ exact: true }"
           class="rounded-full border border-slate-300 dark:border-slate-700 px-3 py-1 capitalize">{{ f }}</a>
      }
    </nav>

    @if (store.saveError(); as message) {
      <p class="mt-4 rounded-md bg-rose-50 dark:bg-rose-950 px-4 py-2 text-sm text-rose-700" role="alert" data-testid="save-error">{{ message }}</p>
    }

    @if (store.loadError(); as message) {
      <div class="mt-4 rounded-md border border-rose-200 bg-rose-50 dark:bg-rose-950 px-4 py-6 text-center" data-testid="load-error">
        <p class="text-rose-700">{{ message }}</p>
        <button class="mt-2 rounded-md border border-rose-300 px-3 py-1 text-sm" (click)="store.reload()">Try again</button>
      </div>
    } @else if (!store.loaded() && store.loading()) {
      <ul class="mt-4 space-y-2" data-testid="skeleton" aria-label="Loading tasks">
        @for (i of [1, 2, 3]; track i) {
          <li class="h-12 animate-pulse rounded-md bg-slate-200 dark:bg-slate-800"></li>
        }
      </ul>
    } @else {
      <ul class="mt-4 divide-y divide-slate-200 dark:divide-slate-800 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        @for (task of visible(); track task.id) {
          <li app-task-item [task]="task" (toggled)="store.toggle($event)" (removed)="store.remove($event)"></li>
        } @empty {
          <li class="px-4 py-6 text-center text-slate-500">{{ emptyText() }}</li>
        }
      </ul>
    }
  `,
})
export default class TaskListPage {
  protected readonly store = inject(TaskStore);
  protected readonly filters = FILTERS;

  /** Bound from ?filter= by withComponentInputBinding(). */
  readonly filter = input<string | undefined>();

  protected readonly active = computed<TaskFilter>(() => {
    const f = this.filter();
    return FILTERS.includes(f as TaskFilter) ? (f as TaskFilter) : 'all';
  });

  protected readonly visible = computed(() => {
    const tasks = this.store.tasks();
    switch (this.active()) {
      case 'open': return tasks.filter((t) => !t.done);
      case 'done': return tasks.filter((t) => t.done);
      default: return tasks;
    }
  });

  protected readonly emptyText = computed(() =>
    this.store.total() === 0 ? 'No tasks yet. Add your first one above.' : `No ${this.active()} tasks.`,
  );

  protected readonly draft = signal({ title: '' });

  protected readonly addForm = form(
    this.draft,
    (s) => titleRules(s.title, (title) => this.store.hasTitle(title)),
    {
      submission: {
        action: async (field) => {
          try {
            await this.store.add(this.draft().title);
          } catch (e) {
            // e.g. 409 from the server: show it under the field, like any other error
            return { kind: 'server', fieldTree: field.title, message: messageOf(e, 'Could not add the task.') };
          }
          this.addForm().reset({ title: '' });   // empty AND untouched again
          return undefined;
        },
      },
    },
  );
}
