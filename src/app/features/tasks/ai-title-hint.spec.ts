import { DeferBlockBehavior, TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { TaskStore } from './task-store';
import { answerTaskList, logIn, provideTaskApiTesting } from './task-api.testing';
import { TYPING_PAUSE_MS } from '../assistant/ai-title-hint';

const reply = (result: string) => new Response(JSON.stringify({ result }), { status: 200 });

describe('Tasks page + AI title hint (Lesson 2.3: debounced)', () => {
  let harness: RouterTestingHarness;
  const page = () => harness.routeNativeElement!;
  const text = (id: string) => page().querySelector(`[data-testid=${id}]`)?.textContent?.trim();
  const input = () => page().querySelector('[data-testid=add-form] input') as HTMLInputElement;
  const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r)); harness.detectChanges(); };
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  /** type like a person: one letter at a time, `gap` ms apart */
  const typeSlowly = async (value: string, gap = 40) => {
    for (let i = input().value.length + 1; i <= value.length; i++) {
      input().value = value.slice(0, i);
      input().dispatchEvent(new Event('input'));
      harness.detectChanges();
      await wait(gap);
    }
  };
  const pause = async () => { await wait(TYPING_PAUSE_MS + 100); await flush(); };
  const drafts = (fetchMock: ReturnType<typeof vi.fn>) => fetchMock.mock.calls.map(([, init]) => JSON.parse(init.body).data.draft);

  beforeEach(async () => {
    TestBed.configureTestingModule({
      deferBlockBehavior: DeferBlockBehavior.Manual, // the AI focus card stays a placeholder: this test is about the form
      providers: [provideRouter(routes, withComponentInputBinding()), provideTaskApiTesting()],
    });
    logIn();
    TestBed.inject(TaskStore);
    await answerTaskList();
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/tasks');
  });

  afterEach(() => vi.unstubAllGlobals());

  it('sends ONE request for a whole sentence typed letter by letter', async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply('Fix the login bug in Safari'));
    vi.stubGlobal('fetch', fetchMock);
    await typeSlowly('fix login bug safari'); // 20 keystrokes
    expect(fetchMock).not.toHaveBeenCalled(); // still typing: nothing sent yet
    await pause();
    expect(drafts(fetchMock)).toEqual(['fix login bug safari']);
    await flush();
    expect(text('ai-hint-title')).toBe('Fix the login bug in Safari');
  });

  it('asks nothing for fewer than 3 words', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await typeSlowly('fix login');
    await pause();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(text('ai-hint')).toBeUndefined();
  });

  it('Use it fills the title, and does not ask the AI about its own answer', async () => {
    const fetchMock = vi.fn().mockResolvedValue(reply('Fix the login bug in Safari'));
    vi.stubGlobal('fetch', fetchMock);
    await typeSlowly('fix login bug safari');
    await pause();
    await flush();
    (page().querySelector('[data-testid=ai-hint] button') as HTMLButtonElement).click();
    await flush();
    expect(input().value).toBe('Fix the login bug in Safari');
    await pause();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(text('ai-hint')).toBeUndefined();
  });

  it('typing on aborts the request for the old draft', async () => {
    const signals: AbortSignal[] = [];
    const fetchMock = vi.fn((_url: string, init: RequestInit) => {
      signals.push(init.signal!);
      return new Promise<Response>(() => {}); // the AI is slow: never answers
    });
    vi.stubGlobal('fetch', fetchMock);
    await typeSlowly('fix login bug');
    await pause();
    expect(text('ai-hint-thinking')).toBe('✨ Thinking of a clearer title…');
    await typeSlowly('fix login bug on safari');
    await pause();
    expect(drafts(fetchMock)).toEqual(['fix login bug', 'fix login bug on safari']);
    expect(signals[0].aborted).toBe(true); // the old request was cancelled: the server stops paying for it
    expect(signals[1].aborted).toBe(false);
  });

  it('a failed suggestion is a quiet line: the form still adds tasks', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { status: 'RESOURCE_EXHAUSTED', message: 'quota' } }), { status: 429 })));
    await typeSlowly('call the bank tomorrow');
    await pause();
    await flush();
    expect(text('ai-hint-unavailable')).toBe("✨ No suggestion: Today's AI limit is used up. Try again tomorrow.");
    expect(input().disabled).toBe(false);
  });
});
