import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { TaskStore } from '../tasks/task-store';
import { answerTaskList, logIn, provideTaskApiTesting } from '../tasks/task-api.testing';

/** A fake Genkit SSE response: we push one "data: …" event at a time and the test decides when. */
function fakeStream() {
  let push!: (event: object) => void;
  let end!: () => void;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const enc = new TextEncoder();
      push = (event) => controller.enqueue(enc.encode(`data: ${JSON.stringify(event)}\n\n`));
      end = () => controller.close();
    },
  });
  return { response: new Response(body, { status: 200 }), push: (e: object) => push(e), end: () => end() };
}

describe('AssistantPage (Lesson 1.2: streaming)', () => {
  let harness: RouterTestingHarness;
  const page = () => harness.routeNativeElement!;
  const text = (id: string) => page().querySelector(`[data-testid=${id}]`)?.textContent?.trim();
  /** let the stream reader, the signals and the view catch up */
  const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r)); harness.detectChanges(); };

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [provideRouter(routes), provideTaskApiTesting()] });
    logIn();
    TestBed.inject(TaskStore); // the store starts loading /api/tasks
    await answerTaskList(); // 'Plan the store' (done) + 'Write the tests'
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/assistant');
  });

  afterEach(() => vi.unstubAllGlobals());

  it('shows the answer piece by piece, then removes the cursor', async () => {
    const sse = fakeStream();
    const fetchMock = vi.fn().mockResolvedValue(sse.response);
    vi.stubGlobal('fetch', fetchMock);

    (page().querySelector('button[type=submit]') as HTMLButtonElement).click();
    await flush();
    expect(text('ai-loading')).toContain('Thinking…');
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.data.tasks.map((t: { title: string }) => t.title)).toEqual(['Write the tests']); // open tasks only

    sse.push({ message: 'Focus on ' });
    await flush();
    expect(text('ai-answer')).toBe('Focus on ▍');

    sse.push({ message: 'the tests.' });
    sse.push({ result: 'Focus on the tests.' });
    sse.end();
    await flush();
    expect(text('ai-answer')).toBe('Focus on the tests.'); // done: no cursor
  });

  it('shows the server message for an error event in the stream', async () => {
    const sse = fakeStream();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sse.response));
    (page().querySelector('button[type=submit]') as HTMLButtonElement).click();
    await flush();
    sse.push({ error: { status: 'UNAVAILABLE', message: 'gemini-3.8-flash is currently experiencing high demand' } });
    await flush();
    expect(text('ai-error')).toBe('UNAVAILABLE: gemini-3.8-flash is currently experiencing high demand');
  });
});
