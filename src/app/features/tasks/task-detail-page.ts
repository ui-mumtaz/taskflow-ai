import { Component, computed, inject, input, linkedSignal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { FormField, FormRoot, form, maxLength } from '@angular/forms/signals';
import { TaskStore, messageOf } from './task-store';
import { TaskDraft } from './task.model';
import { titleRules } from './task-rules';

@Component({
  selector: 'app-task-detail-page',
  imports: [FormField, FormRoot, RouterLink],
  template: `
    <a routerLink="/tasks" class="text-sm text-indigo-600">← All tasks</a>
    @if (!store.loaded()) {
      @if (store.loadError(); as message) {
        <p class="mt-4 text-rose-700">{{ message }}</p>
      } @else {
        <p class="mt-4 text-slate-500" data-testid="detail-loading">Loading the task…</p>
      }
    } @else if (task(); as t) {
      <h1 class="mt-2 text-2xl font-bold">Edit task</h1>
      <form class="mt-4 space-y-4" [formRoot]="editForm" data-testid="edit-form">
        <label class="block">
          <span class="text-sm font-medium">Title</span>
          <input [formField]="editForm.title" class="mt-1 w-full rounded-md bg-transparent border border-slate-300 dark:border-slate-700 px-3 py-2" />
          @if (editForm.title().touched()) {
            @for (e of editForm.title().errors(); track e.kind) {
              <p class="mt-1 text-sm text-rose-600" data-testid="title-error">{{ e.message }}</p>
            }
          }
        </label>
        <label class="block">
          <span class="text-sm font-medium">Notes</span>
          <textarea [formField]="editForm.notes" rows="4" class="mt-1 w-full rounded-md border border-slate-300 dark:border-slate-700 px-3 py-2"></textarea>
          <span class="text-xs text-slate-500">{{ draft().notes.length }} / 200</span>
          @for (e of editForm.notes().errors(); track e.kind) {
            <p class="mt-1 text-sm text-rose-600">{{ e.message }}</p>
          }
        </label>
        <div class="flex gap-2">
          <button class="rounded-md bg-indigo-600 px-4 py-2 font-medium text-white" [disabled]="editForm().submitting()">
            {{ editForm().submitting() ? 'Saving…' : 'Save' }}
          </button>
          <a routerLink="/tasks" class="rounded-md border border-slate-300 dark:border-slate-700 px-4 py-2">Cancel</a>
        </div>
      </form>
    } @else {
      <h1 class="mt-2 text-2xl font-bold">Task not found</h1>
      <p class="mt-1 text-slate-600 dark:text-slate-400">It may have been deleted.</p>
    }
  `,
})
export default class TaskDetailPage {
  protected readonly store = inject(TaskStore);
  private readonly router = inject(Router);

  readonly id = input.required<string>();   // from the route: tasks/:id

  protected readonly task = computed(() => this.store.tasks().find((t) => t.id === this.id()));

  /** A copy for the form: starts from the task, and starts again if the task changes. */
  protected readonly draft = linkedSignal<TaskDraft>(() => ({
    title: this.task()?.title ?? '',
    notes: this.task()?.notes ?? '',
  }));

  readonly editForm = form(
    this.draft,
    (s) => {
      titleRules(s.title, (title) => this.store.hasTitle(title, this.id()));
      maxLength(s.notes, 200, { message: 'Notes can be 200 characters at most.' });
    },
    {
      submission: {
        action: async (field) => {
          try {
            await this.store.update(this.id(), this.draft());   // wait for the server
          } catch (e) {
            return { kind: 'server', fieldTree: field.title, message: messageOf(e, 'Could not save the task.') };
          }
          this.editForm().reset();                 // not dirty any more
          await this.router.navigate(['/tasks']);
          return undefined;
        },
      },
    },
  );
}
