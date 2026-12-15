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

describe('AssistantPage (Lessons 1.2–1.3: streaming chat)', () => {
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

  const all = (id: string) => [...page().querySelectorAll(`[data-testid=${id}]`)];
  const type = (value: string) => {
    const input = page().querySelector('input') as HTMLInputElement;
    input.value = value;
    input.dispatchEvent(new Event('input'));
    harness.detectChanges();
  };
  const submit = () => (page().querySelector('button[type=submit]') as HTMLButtonElement).click();
  /** one full answer: chunks, then the final result */
  const answerWith = async (sse: ReturnType<typeof fakeStream>, result: string) => {
    sse.push({ message: result });
    sse.push({ result });
    sse.end();
    await flush();
  };

  it('shows the answer piece by piece, then moves it into the chat', async () => {
    const sse = fakeStream();
    const fetchMock = vi.fn().mockResolvedValue(sse.response);
    vi.stubGlobal('fetch', fetchMock);

    submit();
    await flush();
    expect(text('ai-loading')).toContain('Thinking…');
    expect(text('msg-user')).toBe('What should I focus on today?');
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.data.tasks.map((t: { title: string }) => t.title)).toEqual(['Write the tests']); // open tasks only
    expect(body.data.history).toEqual([]); // first question: nothing to remember yet

    sse.push({ message: 'Focus on ' });
    await flush();
    expect(text('ai-answer')).toBe('Focus on ▍');

    sse.push({ message: 'the tests.' });
    sse.push({ result: 'Focus on the tests.' });
    sse.end();
    await flush();
    expect(text('ai-answer')).toBeUndefined(); // the streaming bubble is gone…
    expect(text('msg-model')).toBe('Focus on the tests.'); // …the answer is in the chat, no cursor
  });

  it('renders the Markdown, even while it streams', async () => {
    const sse = fakeStream();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sse.response));
    submit();
    await flush();
    sse.push({ message: '* **Write the tests** first\n* then ' });
    await flush();
    const live = page().querySelector('[data-testid=ai-answer]')!;
    expect(live.querySelector('li strong')?.textContent).toBe('Write the tests'); // a real list and real bold
    expect(live.textContent).not.toContain('**');
    await answerWith(sse, '* **Write the tests** first\n* then ship');
    expect(page().querySelectorAll('[data-testid=msg-model] li')).toHaveLength(2);
  });

  it('strips script handlers from the AI answer (Angular sanitizes [innerHTML])', async () => {
    const sse = fakeStream();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sse.response));
    vi.spyOn(console, 'warn').mockImplementation(() => {}); // Angular warns: "sanitizing HTML stripped some content"
    submit();
    await flush();
    await answerWith(sse, 'Your task: <img src="x" onerror="alert(1)"> **Write the tests**');
    const html = page().querySelector('[data-testid=msg-model]')!.innerHTML;
    expect(html).toContain('<img src="x">'); // the image stays…
    expect(html).not.toContain('onerror'); // …the code is gone
    expect(html).toContain('<strong>Write the tests</strong>');
  });

  it('sends the earlier turns with the next question', async () => {
    const first = fakeStream();
    const second = fakeStream();
    const fetchMock = vi.fn().mockResolvedValueOnce(first.response).mockResolvedValueOnce(second.response);
    vi.stubGlobal('fetch', fetchMock);

    submit();
    await flush();
    await answerWith(first, 'Focus on the tests.');
    type('Why that one?');
    submit();
    await flush();
    const body = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(body.data.question).toBe('Why that one?');
    expect(body.data.history).toEqual([
      { role: 'user', text: 'What should I focus on today?' },
      { role: 'model', text: 'Focus on the tests.' },
    ]);
    expect(all('msg-user').map((e) => e.textContent)).toEqual(['What should I focus on today?', 'Why that one?']);
  });

  it('sends at most the last 10 messages', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    for (let i = 1; i <= 7; i++) {
      const sse = fakeStream();
      fetchMock.mockResolvedValueOnce(sse.response);
      type(`Question ${i}`);
      submit();
      await flush();
      await answerWith(sse, `Answer ${i}`);
    }
    const last = JSON.parse(fetchMock.mock.calls[6][1].body).data.history;
    expect(last).toHaveLength(10); // 6 earlier turns = 12 messages, only the last 10 go out
    expect(last[0]).toEqual({ role: 'user', text: 'Question 2' });
    expect(all('msg-user')).toHaveLength(7); // the screen still shows the whole chat
  });

  it('Stop keeps what you already saw, marked as stopped', async () => {
    const sse = fakeStream();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sse.response));
    submit();
    await flush();
    sse.push({ message: 'Focus on' });
    await flush();
    (page().querySelector('button[type=button]') as HTMLButtonElement).click(); // Stop
    await flush();
    expect(text('ai-answer')).toBeUndefined();
    expect(text('msg-model')).toBe('Focus on\n(stopped)');
  });

  it('drops a question that got no answer, so the history still alternates', async () => {
    const failed = fakeStream();
    const ok = fakeStream();
    const fetchMock = vi.fn().mockResolvedValueOnce(failed.response).mockResolvedValueOnce(ok.response);
    vi.stubGlobal('fetch', fetchMock);
    submit();
    await flush();
    failed.push({ error: { status: 'UNAVAILABLE', message: 'high demand' } });
    await flush();
    expect((page().querySelector('input') as HTMLInputElement).value).toBe('What should I focus on today?'); // given back
    type('Try again: what should I focus on?');
    submit();
    await flush();
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).data.history).toEqual([]);
    expect(all('msg-user').map((e) => e.textContent)).toEqual(['Try again: what should I focus on?']);
  });

  it('Clear chat empties the conversation', async () => {
    const sse = fakeStream();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sse.response));
    submit();
    await flush();
    await answerWith(sse, 'Focus on the tests.');
    ([...page().querySelectorAll('button')].find((b) => b.textContent?.includes('Clear chat')) as HTMLButtonElement).click();
    await flush();
    expect(all('msg-user')).toHaveLength(0);
    expect(all('msg-model')).toHaveLength(0);
  });

  it('shows the server message for an error event in the stream', async () => {
    const sse = fakeStream();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(sse.response));
    submit();
    await flush();
    sse.push({ error: { status: 'UNAVAILABLE', message: 'gemini-3.8-flash is currently experiencing high demand' } });
    await flush();
    expect(text('ai-error')).toBe('UNAVAILABLE: gemini-3.8-flash is currently experiencing high demand');
  });
});
