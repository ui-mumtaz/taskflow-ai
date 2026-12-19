import { Component, DestroyRef, inject, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { aiErrorText } from '../../shared/ai-error';
import { TaskStore } from '../tasks/task-store';
import { PlannedTask, notesFor } from '../plan/plan';
import { PHOTO_SHRINKER, PhotoReply, parsePhotoReply } from './photo';
import { AI } from '../../core/auth/token-store';

/** Lesson 2.2's pattern, a third time: everything the photo box can show, as one union. */
type PhotoView =
  | { kind: 'idle' }
  | { kind: 'reading'; preview: string }
  | { kind: 'ready'; preview: string; reply: PhotoReply }
  | { kind: 'failed'; message: string };

/**
 * Lesson 5.2: a photo of your notes. Pick or take a photo, the browser shrinks it, Gemini reads it,
 * and you add the tasks that are right. Nothing is added without your click.
 */
@Component({
  selector: 'app-photo-tasks',
  template: `
    @let v = view();
    <div class="mt-3 rounded-md border border-slate-200 p-3 text-sm dark:border-slate-800" data-testid="photo">
      <label class="inline-block cursor-pointer rounded-md bg-indigo-600 px-3 py-1.5 font-medium text-white has-disabled:cursor-default has-disabled:bg-slate-400">
        {{ v.kind === 'reading' ? '✨ Reading your notes…' : '📷 Photo of your notes' }}
        <!-- capture: on a phone, this opens the camera; on a laptop, the file picker -->
        <input type="file" accept="image/*" capture="environment" class="sr-only" [disabled]="v.kind === 'reading'"
               (change)="pick($event)" data-testid="photo-input" />
      </label>

      @switch (v.kind) {
        @case ('reading') {
          <img [src]="v.preview" alt="Your photo" class="mt-2 max-h-40 rounded border border-slate-200" data-testid="photo-preview" />
        }
        @case ('ready') {
          <div class="mt-2 flex gap-3">
            <img [src]="v.preview" alt="Your photo" class="max-h-40 rounded border border-slate-200" data-testid="photo-preview" />
            <div>
              <p class="text-slate-500" data-testid="photo-seen">I read: {{ v.reply.seen.length ? v.reply.seen.join(' · ') : 'no notes' }}</p>
              @if (v.reply.unreadable) {
                <p class="text-amber-700 dark:text-amber-400" data-testid="photo-unreadable">
                  {{ v.reply.unreadable }} {{ v.reply.unreadable === 1 ? 'note' : 'notes' }} I couldn't read: add {{ v.reply.unreadable === 1 ? 'it' : 'them' }} yourself.
                </p>
              }
            </div>
          </div>
          @if (v.reply.tasks.length === 0) {
            <p class="mt-1" data-testid="photo-none">No task in that photo.</p>
          }
          <ul class="mt-1 space-y-1">
            @for (t of v.reply.tasks; track $index) {
              <li class="flex items-center gap-2" data-testid="photo-task">
                <span class="font-medium">{{ t.title }}</span>
                @if (notesFor(t); as notes) { <span class="text-slate-500">· {{ notes }}</span> }
                @if (added().has($index)) {
                  <span class="ml-auto text-emerald-700 dark:text-emerald-400" data-testid="photo-added">✓ Added</span>
                } @else {
                  <button type="button" class="ml-auto rounded border border-emerald-600 px-2 py-0.5 text-emerald-700 disabled:opacity-50 dark:text-emerald-400"
                          [disabled]="adding()" (click)="add(t, $index)" data-testid="photo-add">Add</button>
                }
              </li>
            }
          </ul>
        }
        @case ('failed') {
          <p class="mt-2 text-rose-700 dark:text-rose-300" data-testid="photo-error">{{ v.message }}</p>
        }
      }
      @if (saveError()) {
        <p class="mt-2 text-rose-700 dark:text-rose-300" data-testid="photo-save-error">{{ saveError() }}</p>
      }
    </div>
  `,
})
export class PhotoTasks {
  private readonly http = inject(HttpClient);
  private readonly store = inject(TaskStore);
  private readonly shrinker = inject(PHOTO_SHRINKER);

  protected readonly notesFor = notesFor;
  protected readonly view = signal<PhotoView>({ kind: 'idle' });
  protected readonly added = signal<ReadonlySet<number>>(new Set());
  protected readonly adding = signal(false);
  protected readonly saveError = signal('');
  private preview = '';

  constructor() {
    inject(DestroyRef).onDestroy(() => URL.revokeObjectURL(this.preview)); // an object URL holds the photo until revoked
  }

  protected async pick(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = ''; // picking the same photo again must fire "change" again
    if (!file) return;
    this.added.set(new Set());
    this.saveError.set('');
    URL.revokeObjectURL(this.preview);
    let photo: Blob;
    try {
      photo = await this.shrinker.shrink(file);
    } catch {
      this.view.set({ kind: 'failed', message: 'This browser cannot open that file as a photo. Try a JPEG or PNG.' });
      return;
    }
    this.preview = URL.createObjectURL(photo);
    this.view.set({ kind: 'reading', preview: this.preview });
    try {
      // like the voice note: the Blob is the body, sent as raw bytes with its own type ("image/jpeg")
      const raw = await firstValueFrom(this.http.post(`${AI}/photo-tasks`, photo));
      this.view.set({ kind: 'ready', preview: this.preview, reply: parsePhotoReply(raw) });
    } catch (e) {
      this.view.set({ kind: 'failed', message: aiErrorText(e) });
    }
  }

  /** Your click is the check: a misread note never reaches the list on its own. */
  protected async add(task: PlannedTask, i: number): Promise<void> {
    this.adding.set(true);
    this.saveError.set('');
    try {
      await this.store.add(task.title, notesFor(task));
      this.added.update((s) => new Set(s).add(i));
    } catch (e) {
      this.saveError.set(e instanceof HttpErrorResponse && typeof e.error?.message === 'string'
        ? `"${task.title}": ${e.error.message}` : 'The task server did not answer: try again.');
    } finally {
      this.adding.set(false);
    }
  }
}
