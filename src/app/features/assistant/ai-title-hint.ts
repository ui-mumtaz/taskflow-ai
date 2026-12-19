import { Component, computed, debounced, inject, input, output, resource, signal } from '@angular/core';
import { aiErrorText } from '../../shared/ai-error';
import { AuthService } from '../../core/auth/auth.service';
import { AI } from '../../core/auth/token-store';

/** Wait this long after the last keystroke before we ask the AI (and pay for it). */
export const TYPING_PAUSE_MS = 800;
/** Fewer words than this: too little for a useful suggestion, so no request. */
const MIN_WORDS = 3;

/** Lesson 2.3: every state of the hint, checked by @default never (Lesson 2.2). */
type HintView =
  | { kind: 'off' } // too short, already used, or nothing new to say
  | { kind: 'typing' } // debounced: waiting for a pause in the typing
  | { kind: 'thinking' } // the request is on its way
  | { kind: 'ready'; title: string } // a suggestion to use
  | { kind: 'unavailable'; message: string }; // the AI failed: a quiet line, the form keeps working

/**
 * Lesson 2.3: while you type a task title, suggest a clearer one.
 * debounced() turns "every keystroke" into "every pause", so we pay for one request, not one per letter.
 */
@Component({
  selector: 'app-ai-title-hint',
  template: `
    @let v = view();
    @let kind = v.kind;
    @switch (kind) {
      @case ('off')
      @case ('typing') {}
      @case ('thinking') {
        <p class="mt-1 text-sm text-slate-500" data-testid="ai-hint-thinking">✨ Thinking of a clearer title…</p>
      }
      @case ('ready') {
        <p class="mt-1 flex items-center gap-2 text-sm text-indigo-700 dark:text-indigo-300" data-testid="ai-hint">
          ✨ <span data-testid="ai-hint-title">{{ v.title }}</span>
          <button type="button" class="rounded border border-indigo-300 px-2 py-0.5 text-xs" (click)="useIt(v.title)">Use it</button>
        </p>
      }
      @case ('unavailable') {
        <p class="mt-1 text-xs text-slate-400" data-testid="ai-hint-unavailable">✨ No suggestion: {{ v.message }}</p>
      }
      @default never;
    }
  `,
})
export class AiTitleHint {
  private readonly auth = inject(AuthService);
  /** What the user has typed so far. */
  readonly draft = input.required<string>();
  /** The user picked the suggestion. */
  readonly use = output<string>();

  private readonly typed = computed(() => this.draft().trim().replace(/\s+/g, ' '));
  /** The draft, but only after the user paused: a Resource that is 'loading' while they keep typing. */
  private readonly settled = debounced(this.typed, TYPING_PAUSE_MS);
  /** A suggestion the user already took: don't ask the AI to improve its own answer. */
  private readonly used = signal('');

  protected readonly suggestion = resource({
    // chain(): while settled is still waiting, this resource waits too. No request per keystroke.
    params: ({ chain }) => {
      const draft = chain(this.settled);
      if (draft.split(' ').length < MIN_WORDS || draft === this.used()) return undefined; // undefined = idle, no request
      return draft;
    },
    // a new draft aborts the request for the old one (abortSignal), and the server stops paying too
    loader: async ({ params, abortSignal }) => {
      const res = await fetch(`${AI}/suggest-title`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(await this.auth.authHeaders()) }, // Lesson 6.1
        body: JSON.stringify({ data: { draft: params } }),
        signal: abortSignal,
      });
      if (!res.ok) throw new Error(`Server returned: ${res.status}: ${await res.text()}`); // the format aiErrorText reads
      return ((await res.json()) as { result: string }).result;
    },
  });

  protected readonly view = computed<HintView>(() => {
    if (this.settled.isLoading()) return { kind: 'typing' };
    const s = this.suggestion;
    if (s.status() === 'idle') return { kind: 'off' };
    if (s.isLoading()) return { kind: 'thinking' };
    const error = s.error();
    if (error) return { kind: 'unavailable', message: aiErrorText(error) };
    const title = s.hasValue() ? s.value() : '';
    return title && title.toLowerCase() !== this.typed().toLowerCase() ? { kind: 'ready', title } : { kind: 'off' };
  });

  protected useIt(title: string): void {
    this.used.set(title);
    this.use.emit(title);
  }
}
