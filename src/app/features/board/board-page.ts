import { Component, ElementRef, Injector, afterNextRender, computed, inject, signal } from '@angular/core';
import { CdkDrag, CdkDragDrop, CdkDropList, CdkDropListGroup } from '@angular/cdk/drag-drop';
import { TaskStore } from '../tasks/task-store';
import { Task } from '../tasks/task.model';

interface Column {
  id: 'open' | 'done';
  title: string;
  done: boolean;
  tasks: Task[];
}

@Component({
  selector: 'app-board-page',
  imports: [CdkDropListGroup, CdkDropList, CdkDrag],
  template: `
    <h1 class="text-2xl font-bold">Board</h1>
    <p class="mt-1 text-sm text-slate-600 dark:text-slate-400" data-testid="board-counts">
      {{ store.openCount() }} open · {{ store.doneCount() }} done
    </p>

    @if (store.saveError(); as message) {
      <p class="mt-4 rounded-md bg-rose-50 px-4 py-2 text-sm text-rose-700" role="alert" data-testid="save-error">{{ message }}</p>
    }

    <div class="mt-6 grid gap-6 md:grid-cols-2" cdkDropListGroup>
      @for (column of columns(); track column.id) {
        <section class="rounded-lg bg-slate-100 p-4 dark:bg-slate-800" [attr.aria-labelledby]="'col-' + column.id">
          <h2 [id]="'col-' + column.id" class="font-semibold">{{ column.title }} ({{ column.tasks.length }})</h2>
          <ul class="mt-3 min-h-24 space-y-2" cdkDropList [cdkDropListData]="column.done" (cdkDropListDropped)="drop($event)"
              [attr.data-testid]="'column-' + column.id">
            @for (task of column.tasks; track task.id) {
              <li cdkDrag [cdkDragData]="task" class="flex items-center gap-2 rounded-md bg-white px-3 py-2 shadow-sm dark:bg-slate-900">
                <span class="flex-1">{{ task.title }}</span>
                <button type="button" class="rounded px-2 py-1 text-sm text-indigo-600 dark:text-indigo-300" [attr.data-move]="task.id"
                        [attr.aria-label]="'Move ' + task.title + ' to ' + (column.done ? 'Open' : 'Done')"
                        (click)="move(task, !column.done)">
                  {{ column.done ? '← Open' : 'Done →' }}
                </button>
              </li>
            } @empty {
              <li class="px-3 py-6 text-center text-sm text-slate-500">Drop a task here</li>
            }
          </ul>
        </section>
      }
    </div>

    <p class="sr-only" aria-live="polite" data-testid="announcer">{{ announcement() }}</p>
  `,
})
export default class BoardPage {
  protected readonly store = inject(TaskStore);
  protected readonly announcement = signal('');
  private readonly host: ElementRef<HTMLElement> = inject(ElementRef);
  private readonly injector = inject(Injector);

  /** Two columns, computed from the store: the board never keeps its own copy of the tasks. */
  protected readonly columns = computed<Column[]>(() => [
    { id: 'open', title: 'Open', done: false, tasks: this.store.tasks().filter((t) => !t.done) },
    { id: 'done', title: 'Done', done: true, tasks: this.store.tasks().filter((t) => t.done) },
  ]);

  /** A drop only changes the store; the columns follow. */
  protected drop(event: CdkDragDrop<boolean, boolean, Task>): void {
    if (event.previousContainer === event.container) return;
    this.move(event.item.data, event.container.data);
  }

  protected move(task: Task, done: boolean): void {
    this.store.setDone(task.id, done);
    this.announcement.set(`Moved ${task.title} to ${done ? 'Done' : 'Open'}.`);
    // The card is rendered again in the other column, and the button that had focus is gone.
    // After that render, put focus on the card's new button, so the keyboard user stays on it.
    afterNextRender(() => this.host.nativeElement.querySelector<HTMLElement>(`[data-move="${task.id}"]`)?.focus(), { injector: this.injector });
  }
}
