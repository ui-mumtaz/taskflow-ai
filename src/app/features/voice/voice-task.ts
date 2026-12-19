import { Component, DestroyRef, inject, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { aiErrorText } from '../../shared/ai-error';
import { TaskStore } from '../tasks/task-store';
import { PlannedTask, notesFor } from '../plan/plan';
import { VOICE_RECORDER } from './recorder';
import { MAX_SECONDS, VoiceReply, micErrorText, parseVoiceReply } from './voice';
import { AI } from '../../core/auth/token-store';

/** Lesson 2.2's pattern again: everything the voice box can show, as one union. */
type VoiceView =
  | { kind: 'idle' }
  | { kind: 'asking' } // waiting for the browser's "Allow microphone?" answer
  | { kind: 'recording'; seconds: number }
  | { kind: 'thinking' }
  | { kind: 'ready'; reply: VoiceReply }
  | { kind: 'failed'; message: string };

/**
 * Lesson 5.1: speak a task. Record a voice note, Gemini hears it and writes the tasks,
 * and you add the ones that are right. Nothing is added without your click.
 */
@Component({
  selector: 'app-voice-task',
  template: `
    @let v = view();
    <div class="mt-3 rounded-md border border-slate-200 p-3 text-sm dark:border-slate-800" data-testid="voice">
      @switch (v.kind) {
        @case ('recording') {
          <button type="button" class="rounded-md bg-rose-600 px-3 py-1.5 font-medium text-white" (click)="stop()" data-testid="voice-stop">
            ■ Stop · {{ v.seconds }} s of {{ maxSeconds }}
          </button>
          <span class="ml-2 text-rose-600" aria-live="polite">● Recording</span>
        }
        @case ('asking') {
          <button type="button" class="rounded-md bg-slate-400 px-3 py-1.5 font-medium text-white" disabled>Waiting for the microphone…</button>
        }
        @case ('thinking') {
          <button type="button" class="rounded-md bg-slate-400 px-3 py-1.5 font-medium text-white" disabled data-testid="voice-thinking">✨ Listening…</button>
        }
        @default {
          <button type="button" class="rounded-md bg-indigo-600 px-3 py-1.5 font-medium text-white" (click)="start()" data-testid="voice-start">
            🎤 Speak a task
          </button>
        }
      }

      @switch (v.kind) {
        @case ('ready') {
          <p class="mt-2 text-slate-500" data-testid="voice-heard">I heard: “{{ v.reply.heard || '…' }}”</p>
          @if (v.reply.tasks.length === 0) {
            <p class="mt-1" data-testid="voice-none">No task in that. Try: “Remind me to call the bank on Friday.”</p>
          }
          <ul class="mt-1 space-y-1">
            @for (t of v.reply.tasks; track $index) {
              <li class="flex items-center gap-2" data-testid="voice-task">
                <span class="font-medium">{{ t.title }}</span>
                @if (notesFor(t); as notes) { <span class="text-slate-500">· {{ notes }}</span> }
                @if (added().has($index)) {
                  <span class="ml-auto text-emerald-700 dark:text-emerald-400" data-testid="voice-added">✓ Added</span>
                } @else {
                  <button type="button" class="ml-auto rounded border border-emerald-600 px-2 py-0.5 text-emerald-700 disabled:opacity-50 dark:text-emerald-400"
                          [disabled]="adding()" (click)="add(t, $index)" data-testid="voice-add">Add</button>
                }
              </li>
            }
          </ul>
        }
        @case ('failed') {
          <p class="mt-2 text-rose-700 dark:text-rose-300" data-testid="voice-error">{{ v.message }}</p>
        }
      }
      @if (saveError()) {
        <p class="mt-2 text-rose-700 dark:text-rose-300" data-testid="voice-save-error">{{ saveError() }}</p>
      }
    </div>
  `,
})
export class VoiceTask {
  private readonly http = inject(HttpClient);
  private readonly store = inject(TaskStore);
  private readonly recorder = inject(VOICE_RECORDER)();

  protected readonly maxSeconds = MAX_SECONDS;
  protected readonly notesFor = notesFor;
  protected readonly view = signal<VoiceView>({ kind: 'idle' });
  /** The tasks (by index) you already added from this voice note. */
  protected readonly added = signal<ReadonlySet<number>>(new Set());
  protected readonly adding = signal(false);
  protected readonly saveError = signal('');
  private timer?: ReturnType<typeof setInterval>;

  constructor() {
    // leaving the page mid-recording: stop the clock and let go of the microphone
    inject(DestroyRef).onDestroy(() => {
      clearInterval(this.timer);
      this.recorder.cancel();
    });
  }

  protected async start(): Promise<void> {
    this.added.set(new Set());
    this.saveError.set('');
    this.view.set({ kind: 'asking' });
    try {
      await this.recorder.start();
    } catch (e) {
      this.view.set({ kind: 'failed', message: micErrorText(e) });
      return;
    }
    this.view.set({ kind: 'recording', seconds: 0 });
    this.timer = setInterval(() => {
      const v = this.view();
      if (v.kind !== 'recording') return;
      if (v.seconds + 1 >= MAX_SECONDS) void this.stop(); // the cap: a forgotten recording can't run up the bill
      else this.view.set({ kind: 'recording', seconds: v.seconds + 1 });
    }, 1000);
  }

  protected async stop(): Promise<void> {
    clearInterval(this.timer);
    this.view.set({ kind: 'thinking' });
    let audio: Blob;
    try {
      audio = await this.recorder.stop(); // stopped, and turned into WAV
    } catch {
      this.view.set({ kind: 'failed', message: 'Could not read the recording. Try again.' });
      return;
    }
    if (audio.size < 1000) {
      this.view.set({ kind: 'failed', message: 'That was too short. Press the button, say the task, then press Stop.' });
      return;
    }
    try {
      // the Blob is the body: HttpClient sends its bytes with its type ("audio/wav"). No JSON, no base64.
      const raw = await firstValueFrom(this.http.post(`${AI}/voice-task`, audio));
      this.view.set({ kind: 'ready', reply: parseVoiceReply(raw) });
    } catch (e) {
      this.view.set({ kind: 'failed', message: aiErrorText(e) });
    }
  }

  /** Your click is the check: a misheard task never reaches the list on its own. */
  protected async add(task: PlannedTask, i: number): Promise<void> {
    this.adding.set(true);
    this.saveError.set('');
    try {
      await this.store.add(task.title, notesFor(task));
      this.added.update((s) => new Set(s).add(i));
    } catch (e) {
      // a 409 has words for people ("You already have this task.")
      this.saveError.set(e instanceof HttpErrorResponse && typeof e.error?.message === 'string'
        ? `"${task.title}": ${e.error.message}` : 'The task server did not answer: try again.');
    } finally {
      this.adding.set(false);
    }
  }
}
