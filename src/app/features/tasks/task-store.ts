import { API as OUR_API } from '../../core/auth/token-store';
import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse, httpResource } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { Task, TaskDraft } from './task.model';
import { AuthService } from '../../core/auth/auth.service';

const API = `${OUR_API}/tasks`;

/** The server's message for a failed request, or a fallback. */
export function messageOf(error: unknown, fallback: string): string {
  return error instanceof HttpErrorResponse && typeof error.error?.message === 'string' ? error.error.message : fallback;
}

@Injectable({ providedIn: 'root' })
export class TaskStore {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);

  /** GET /api/tasks for the user who is logged in. No user → no request, and the list is empty. */
  private readonly list = httpResource<Task[]>(() => (this.auth.user() ? API : undefined), { defaultValue: [] });

  /** Never read list.value() directly: it throws while the resource is in an error state. */
  readonly tasks = computed(() => (this.list.hasValue() ? this.list.value() : []));
  readonly loading = this.list.isLoading;
  readonly loaded = computed(() => this.list.status() === 'resolved' || this.list.status() === 'local');
  readonly loadError = computed(() => (this.list.error() ? 'Could not load your tasks.' : null));
  /** The last failed save (toggle or delete), shown above the list. */
  readonly saveError = signal<string | null>(null);

  readonly total = computed(() => this.tasks().length);
  readonly doneCount = computed(() => this.tasks().filter((t) => t.done).length);
  readonly openCount = computed(() => this.total() - this.doneCount());

  reload(): void {
    this.list.reload();
  }

  /** AI 4.2: a task that changed somewhere else (you approved an agent's proposal). Put it in the list, no reload. */
  upsert(task: Task): void {
    this.list.update((list) => (list.some((t) => t.id === task.id) ? list.map((t) => (t.id === task.id ? task : t)) : [...list, task]));
  }

  /** Pessimistic: the server gives the task its id, so we wait for it. */
  async add(title: string, notes = ''): Promise<Task> {
    const task = await firstValueFrom(this.http.post<Task>(API, { title, notes }));
    this.list.update((list) => [...list, task]);
    return task;
  }

  /** Pessimistic too: the edit page waits for the server before it leaves. */
  async update(id: string, draft: TaskDraft): Promise<Task> {
    const saved = await firstValueFrom(this.http.patch<Task>(`${API}/${id}`, draft));
    this.replace(id, () => saved);
    return saved;
  }

  /** AI 5.3: an agent's request the user approved. Pessimistic: the agent is told what really happened. */
  async markDone(id: string): Promise<Task> {
    const saved = await firstValueFrom(this.http.patch<Task>(`${API}/${id}`, { done: true }));
    this.replace(id, () => saved);
    return saved;
  }

  /** Optimistic: flip it now, undo only this task if the server says no. */
  toggle(id: string): void {
    const task = this.tasks().find((t) => t.id === id);
    if (task) this.setDone(id, !task.done);
  }

  /** Optimistic: move it now (checkbox, board drop or Move button), undo only this task if the server says no. */
  setDone(id: string, done: boolean): void {
    const task = this.tasks().find((t) => t.id === id);
    if (!task || task.done === done) return;
    this.saveError.set(null);
    this.replace(id, (t) => ({ ...t, done }));
    this.http.patch<Task>(`${API}/${id}`, { done }).subscribe({
      error: (e) => {
        this.replace(id, (t) => ({ ...t, done: !done }));
        this.saveError.set(messageOf(e, `Could not save "${task.title}".`));
      },
    });
  }

  /** Optimistic: remove it now, put it back where it was if the server says no. */
  remove(id: string): void {
    const index = this.tasks().findIndex((t) => t.id === id);
    if (index < 0) return;
    const task = this.tasks()[index];
    this.saveError.set(null);
    this.list.update((list) => list.filter((t) => t.id !== id));
    this.http.delete(`${API}/${id}`).subscribe({
      error: (e) => {
        this.list.update((list) => [...list.slice(0, index), task, ...list.slice(index)]);
        this.saveError.set(messageOf(e, `Could not delete "${task.title}".`));
      },
    });
  }

  /** True when another task already has this title (case and spaces ignored). */
  hasTitle(title: string, exceptId?: string): boolean {
    const wanted = title.trim().toLowerCase();
    return this.tasks().some((t) => t.id !== exceptId && t.title.toLowerCase() === wanted);
  }

  private replace(id: string, change: (t: Task) => Task): void {
    this.list.update((list) => list.map((t) => (t.id === id ? change(t) : t)));
  }
}
