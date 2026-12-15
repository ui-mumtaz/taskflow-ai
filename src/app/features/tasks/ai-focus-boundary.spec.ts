import { ErrorHandler } from '@angular/core';
import { DeferBlockBehavior, DeferBlockState, TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { TaskStore } from './task-store';
import { answerTaskList, httpTesting, logIn, provideTaskApiTesting } from './task-api.testing';
import { fakeStream } from '../assistant/ai-stream.testing';

/** A JSON error reply from our AI server (Lesson 1.3), as fetch would see it. */
const errorReply = (status: number, code: string, message: string) =>
  new Response(JSON.stringify({ error: { status: code, message } }), { status });

describe('Tasks page + AI focus card (Lesson 2.1: @boundary)', () => {
  let harness: RouterTestingHarness;
  const viewErrors: string[] = [];
  const page = () => harness.routeNativeElement!;
  const text = (id: string) => page().querySelector(`[data-testid=${id}]`)?.textContent?.trim();
  const titles = () => [...page().querySelectorAll('li a')].map((a) => a.textContent!.trim());
  const button = (label: string) => [...page().querySelectorAll('button')].find((b) => b.textContent?.includes(label)) as HTMLButtonElement;
  const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r)); harness.detectChanges(); };

  beforeEach(async () => {
    viewErrors.length = 0;
    TestBed.configureTestingModule({
      deferBlockBehavior: DeferBlockBehavior.Manual, // the test decides when @defer (on idle) has loaded
      providers: [
        provideRouter(routes, withComponentInputBinding()), provideTaskApiTesting(),
        // record what the boundary reports, instead of printing it
        { provide: ErrorHandler, useValue: { handleError: () => {}, onViewError: (e: Error) => viewErrors.push(e.message) } },
      ],
    });
    logIn();
    TestBed.inject(TaskStore);
    await answerTaskList(); // 'Plan the store' (done) + 'Write the tests'
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/tasks');
  });

  /** like the browser after "idle": the @defer block loads the card */
  const loadCard = async () => {
    const [card] = await harness.fixture.getDeferBlocks();
    await card.render(DeferBlockState.Complete);
  };

  it('starts with a placeholder: the AI code is not loaded with the task list', async () => {
    expect(text('ai-focus')).toBeUndefined();
    expect(titles()).toEqual(['Plan the store', 'Write the tests']);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('sends nothing until the user asks', async () => {
    await loadCard();
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    expect(button('What should I do first?')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled(); // every request costs tokens
  });

  it('shows the answer as Markdown when the AI works', async () => {
    await loadCard();
    const sse = fakeStream();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sse.response));
    button('What should I do first?').click();
    await flush();
    expect(text('ai-focus-loading')).toBe('Thinking…');
    sse.push({ message: 'Start with **Write the tests**.' });
    sse.push({ result: 'Start with **Write the tests**.' });
    sse.end();
    await flush();
    expect(page().querySelector('[data-testid=ai-focus-text] strong')?.textContent).toBe('Write the tests');
  });

  it('replaces only the card when the daily limit is used up (429)', async () => {
    await loadCard();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(errorReply(429, 'RESOURCE_EXHAUSTED', 'Rate limit exceeded')));
    button('What should I do first?').click();
    await flush();
    expect(text('ai-focus-limit')).toContain("today's AI limit is used up");
    expect(text('ai-focus')).toBeUndefined(); // the card is gone…
    expect(titles()).toEqual(['Plan the store', 'Write the tests']); // …the tasks are still here
    expect(viewErrors[0]).toContain('Resource is currently in an error state'); // value() threw, the boundary caught it
  });

  it('keeps the rest of the page working after the card failed', async () => {
    await loadCard();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(errorReply(429, 'RESOURCE_EXHAUSTED', 'Rate limit exceeded')));
    button('What should I do first?').click();
    await flush();
    (page().querySelectorAll('li input')[1] as HTMLInputElement).click();
    harness.detectChanges();
    expect(text('counts')).toBe('0 open · 2 done · 2 total');
    httpTesting().expectOne({ method: 'PATCH', url: '/api/tasks/t2' }).flush({});
  });

  it('offers Try again for other errors, and $reset() brings back a fresh card', async () => {
    await loadCard();
    const fetchMock = vi.fn().mockResolvedValue(errorReply(502, 'X', ''));
    vi.stubGlobal('fetch', fetchMock);
    button('What should I do first?').click();
    await flush();
    expect(text('ai-focus-error')).toContain('Cannot reach TaskFlow AI');
    button('Try again').click();
    await flush();
    await loadCard(); // $reset() renders the @boundary content again: a new @defer block, a new AiFocusCard…
    expect(button('What should I do first?')).toBeTruthy(); // …back at its button
    expect(fetchMock).toHaveBeenCalledTimes(1); // no new (paid) request by itself
  });

  it('never shows internal details of a 500 to the user', async () => {
    await loadCard();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(errorReply(500, 'INTERNAL', 'Failed to fetch from https://generativelanguage.googleapis.com/…: fetch failed')));
    button('What should I do first?').click();
    await flush();
    expect(text('ai-focus-error')).toContain('TaskFlow AI could not answer. Try again.');
    expect(text('ai-focus-error')).not.toContain('googleapis');
  });
});
