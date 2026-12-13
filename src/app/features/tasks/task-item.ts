import { Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { Task } from './task.model';

@Component({
  selector: 'li[app-task-item]',
  imports: [RouterLink],
  host: { class: 'flex items-center gap-3 px-4 py-3' },
  template: `
    <input type="checkbox" [checked]="task().done" (change)="toggled.emit(task().id)" />
    <a [routerLink]="['/tasks', task().id]" class="flex-1" [class.line-through]="task().done" [class.text-slate-400]="task().done">{{ task().title }}</a>
    <button class="text-sm text-rose-600" (click)="removed.emit(task().id)">Delete</button>
  `,
})
export class TaskItem {
  readonly task = input.required<Task>();
  readonly toggled = output<string>();
  readonly removed = output<string>();
}
