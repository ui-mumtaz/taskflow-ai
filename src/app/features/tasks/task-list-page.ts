import { Component, computed, inject, input, signal } from '@angular/core';
import { FormField, FormRoot, form } from '@angular/forms/signals';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { TaskStore, messageOf } from './task-store';
import { TaskItem } from './task-item';
import { titleRules } from './task-rules';
import { AiFocusCard } from '../assistant/ai-focus-card';
import { AiTitleHint } from '../assistant/ai-title-hint';
import { aiErrorText, aiStatus } from '../../shared/ai-error';
import { VoiceTask } from '../voice/voice-task';
import { PhotoTasks } from '../photo/photo-tasks';
import { AgentRequests } from '../webmcp/agent-requests';

export type TaskFilter = 'all' | 'open' | 'done';
const FILTERS: TaskFilter[] = ['all', 'open', 'done'];

@Component({
  selector: 'app-task-list-page',
  imports: [RouterLink, RouterLinkActive, TaskItem, FormField, FormRoot, AiFocusCard, AiTitleHint, VoiceTask, PhotoTasks, AgentRequests],
  template: `
    <h1 class="text-2xl font-bold">Tasks</h1>
    <p class="mt-1 text-sm text-slate-600 dark:text-slate-400" data-testid="counts">
      {{ store.openCount() }} open · {{ store.doneCount() }} done · {{ store.total() }} total
    </p>

    <!-- Lesson 2.1: the AI is an extra. If the card throws while rendering, only the card is replaced. -->
    @boundary {
      <!-- @defer: marked + the Genkit client download after the page is idle, not with the task list -->
      @defer (on idle) {
        <app-ai-focus-card />
      } @placeholder {
        <div class="mt-4 h-[66px] rounded-md border border-indigo-200 bg-indigo-50 dark:border-indigo-900 dark:bg-indigo-950"></div>
      }
    } @error (when isRateLimit($error)) {
      <p class="mt-4 rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950 dark:text-amber-200" data-testid="ai-focus-limit">
        ✨ AI focus is resting: today's AI limit is used up. Your tasks work as always.
      </p>
    } @error (let error = $error) {
      <div class="mt-4 flex items-center justify-between gap-3 rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950 dark:text-rose-300" data-testid="ai-focus-error">
        <span>✨ {{ aiErrorText(error) }}</span>
        <button type="button" class="rounded-md border border-rose-300 px-3 py-1" (click)="$reset()">Try again</button>
      </div>
    }

    <form class="mt-4" [formRoot]="addForm" data-testid="add-form">
      <div class="flex gap-2">
        <input [formField]="addForm.title" class="flex-1 rounded-md bg-transparent border border-slate-300 dark:border-slate-700 px-3 py-2" placeholder="What needs doing?" />
        <button class="rounded-md bg-indigo-600 px-4 py-2 font-medium text-white disabled:opacity-50" [disabled]="addForm().submitting()">
          {{ addForm().submitting() ? 'Adding…' : 'Add' }}
        </button>
      </div>
      <!-- Lesson 2.3: a clearer title, suggested after you pause typing (debounced) -->
      <app-ai-title-hint [draft]="draft().title" (use)="useTitle($event)" />
      @if (addForm.title().touched()) {
        @for (e of addForm.title().errors(); track e.kind) {
          <p class="mt-1 text-sm text-rose-600" data-testid="title-error">{{ e.message }}</p>
        }
      }
    </form>

    <!-- Lesson 5.1: speak a task. Its own chunk, loaded when the page is idle: the list never waits for it -->
    @defer (on idle) {
      <app-voice-task />
    } @placeholder {
      <div class="mt-3 h-[58px] rounded-md border border-slate-200 dark:border-slate-800"></div>
    }

    <!-- Lesson 5.2: a photo of your notes. Its own chunk too: the list never waits for the canvas code -->
    @defer (on idle) {
      <app-photo-tasks />
    } @placeholder {
      <div class="mt-3 h-[58px] rounded-md border border-slate-200 dark:border-slate-800"></div>
    }

    <!-- Lesson 5.3: WebMCP. AI agents in this tab see TaskFlow's tools; their requests wait here for your click.
         Only once the list is loaded: an agent that calls list_tasks gets your tasks, not "still loading". -->
    @if (store.loaded()) {
      @defer (on idle) {
        <app-agent-requests />
      }
    }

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

  /** Lesson 2.1: a 429 from our AI server (Lesson 1.3) means the daily limit: a retry button would only fail again. */
  protected isRateLimit(error: unknown): boolean {
    return aiStatus(error) === 429;
  }
  protected readonly aiErrorText = aiErrorText;

  protected readonly draft = signal({ title: '' });

  /** Lesson 2.3: the user took the AI's title. They can still edit it before Add. */
  protected useTitle(title: string): void {
    this.draft.set({ title });
  }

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
