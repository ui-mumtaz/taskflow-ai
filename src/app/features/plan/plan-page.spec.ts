import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { TaskStore } from '../tasks/task-store';
import { answerTaskList, httpTesting, logIn, provideTaskApiTesting } from '../tasks/task-api.testing';

/** Gemini's real answer from the lab (evidence 71), as the server sends it. */
const REAL_PLAN = {
  result: {
    tasks: [
      { title: 'Go to the dentist', notes: 'At 4', day: 'Tuesday' },
      { title: 'Finish the quarterly report', notes: '', day: 'Friday' },
      { title: 'Call mom', notes: 'This weekend', day: 'Saturday' },
      { title: 'Buy a birthday gift for Sam', notes: '', day: 'Anytime' },
    ],
    alreadyHave: [],
  },
};
const SENTENCE = 'dentist on tuesday at 4, finish the quarterly report by friday, call mom this weekend, and buy a birthday gift for sam';

describe('Plan my week (Lessons 3.1–3.2: structured output, httpResource parse, a tool)', () => {
  let harness: RouterTestingHarness;
  const page = () => harness.routeNativeElement!;
  const el = <T extends Element>(id: string) => page().querySelector(`[data-testid=${id}]`) as T | null;
  const text = (id: string) => el(id)?.textContent?.replace(/\s+/g, ' ').trim();
  const write = (value: string) => {
    const t = el<HTMLTextAreaElement>('plan-text')!;
    t.value = value;
    t.dispatchEvent(new Event('input'));
    harness.detectChanges();
  };
  /** Let promises and effects run. Not whenStable(): an open request keeps the app "unstable". */
  const flush = async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r));
    TestBed.tick(); // httpResource sends from an effect
    harness.detectChanges();
  };
  const planIt = async () => {
    el<HTMLButtonElement>('plan-it')!.click();
    await flush();
  };
  const planRequest = () => httpTesting().expectOne({ method: 'POST', url: '/ai/plan-week' });
  const answer = async (body: object, opts?: { status: number; statusText: string }) => {
    planRequest().flush(body, opts);
    await flush();
  };

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [provideRouter(routes), provideTaskApiTesting()] });
    logIn();
    TestBed.inject(TaskStore);
    await answerTaskList();
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/plan');
  });
  afterEach(() => httpTesting().verify());

  it('sends one POST with the sentence, then groups the checked plan by day', async () => {
    write('gym');
    expect(el<HTMLButtonElement>('plan-it')!.disabled).toBe(true); // under 10 characters: nothing to plan

    write(SENTENCE);
    await planIt();
    const req = planRequest();
    expect(req.request.body).toEqual({ data: { text: SENTENCE } });
    expect(text('plan-planning')).toBe('✨ Planning your week…');

    req.flush(REAL_PLAN);
    await flush();
    const days = [...page().querySelectorAll('[data-testid=plan] h2')].map((h) => h.textContent);
    expect(days).toEqual(['Tuesday', 'Friday', 'Saturday', 'Anytime']);
    expect(text('plan-add')).toBe('Add 4 tasks');
  });

  it('lists what you already have, and adds only the new tasks (Lesson 3.2: the listOpenTasks tool)', async () => {
    write('This week: call the bank about my lost card, finish the Angular slides by Wednesday, and book a dentist appointment for Thursday at 10.');
    await planIt();
    // Gemini's real answer after it called listOpenTasks (evidence 86)
    await answer({ result: {
      tasks: [{ title: 'Book a dentist appointment', notes: 'At 10 AM', day: 'Thursday' }],
      alreadyHave: ['call bank about lost card', 'Finish the angular slides'],
    } });
    const already = [...page().querySelectorAll('[data-testid=plan-already] li')].map((li) => li.textContent);
    expect(already).toEqual(['call bank about lost card', 'Finish the angular slides']);
    expect(text('plan-add')).toBe('Add 1 task');

    el<HTMLButtonElement>('plan-add')!.click();
    await flush();
    const save = httpTesting().expectOne('/api/tasks');
    expect(save.request.body).toEqual({ title: 'Book a dentist appointment', notes: 'Thursday · At 10 AM' });
    save.flush({ id: 'p1', title: 'Book a dentist appointment', notes: 'Thursday · At 10 AM', done: false, createdAt: 11 });
    await flush();
    expect(text('plan-added')).toBe('Added 1 task. See them');
  });

  it('says so when everything is already on your list', async () => {
    write('finish the angular slides and call the bank');
    await planIt();
    await answer({ result: { tasks: [], alreadyHave: ['Finish the angular slides', 'call bank about lost card'] } });
    expect(text('plan-nothing-new')).toBe("Nothing new to add: it's all on your list.");
    expect(el('plan-add')).toBeNull();
  });

  it('adds only the checked tasks, in order, with the day in the notes', async () => {
    write(SENTENCE);
    await planIt();
    await answer(REAL_PLAN);

    const boxes = page().querySelectorAll<HTMLInputElement>('[data-testid=plan] input[type=checkbox]');
    boxes[1].click(); // skip the report
    harness.detectChanges();
    expect(text('plan-add')).toBe('Add 3 tasks');

    el<HTMLButtonElement>('plan-add')!.click();
    const sent: unknown[] = [];
    for (let n = 1; n <= 3; n++) {
      await flush();
      const req = httpTesting().expectOne({ method: 'POST', url: '/api/tasks' });
      sent.push(req.request.body);
      req.flush({ id: `p${n}`, ...(req.request.body as object), done: false, createdAt: 10 + n });
    }
    await flush();
    expect(sent).toEqual([
      { title: 'Go to the dentist', notes: 'Tuesday · At 4' },
      { title: 'Call mom', notes: 'Saturday · This weekend' },
      { title: 'Buy a birthday gift for Sam', notes: '' },
    ]);
    expect(text('plan-added')).toBe('Added 3 tasks. See them');
    expect(el('plan')).toBeNull(); // back to idle
    expect(TestBed.inject(TaskStore).total()).toBe(5); // 2 seed tasks + 3 new
  });

  it('turns an answer in the wrong shape into a clear error (ZodError → bad-answer)', async () => {
    write(SENTENCE);
    await planIt();
    // the naive prompt's real drift (evidence 70): "Weekend" and null are not days
    await answer({ result: { tasks: [{ title: 'Call mom', notes: '', day: 'Weekend' }], alreadyHave: [] } });
    expect(text('plan-error')).toBe('✨ TaskFlow AI sent an answer in the wrong shape. Try again.');
    expect(el('plan-add')).toBeNull(); // nothing half-valid reaches the Add button
  });

  it('shows readable messages for HTTP failures', async () => {
    write(SENTENCE);
    await planIt();
    await answer({ error: { status: 'RESOURCE_EXHAUSTED', message: 'Rate limit exceeded' } }, { status: 429, statusText: 'Too Many Requests' });
    expect(text('plan-error')).toBe("✨ Today's AI limit is used up. Try again tomorrow.");

    await planIt();
    planRequest().error(new ProgressEvent('error')); // no answer at all: status 0
    await flush();
    expect(text('plan-error')).toBe('✨ Cannot reach TaskFlow AI. Is "npm run ai" running?');
    expect(el<HTMLButtonElement>('plan-it')!.disabled).toBe(false); // you can try again
  });

  it('a failed save keeps the plan, and the retry adds only what is missing', async () => {
    write(SENTENCE);
    await planIt();
    await answer(REAL_PLAN);
    const boxes = page().querySelectorAll<HTMLInputElement>('[data-testid=plan] input[type=checkbox]');
    boxes[2].click();
    boxes[3].click(); // keep 2 tasks
    harness.detectChanges();

    el<HTMLButtonElement>('plan-add')!.click();
    await flush();
    httpTesting().expectOne('/api/tasks').flush({ id: 'p1', title: 'Go to the dentist', notes: 'Tuesday · At 4', done: false, createdAt: 11 });
    await flush();
    httpTesting().expectOne('/api/tasks').flush('down', { status: 500, statusText: 'Server Error' });
    await flush();
    expect(text('plan-save-error')).toBe('Saved 1 of 2 tasks. The task server did not answer: try again.');
    expect(text('plan-add')).toBe('Add 1 task');

    el<HTMLButtonElement>('plan-add')!.click();
    await flush();
    const retry = httpTesting().expectOne('/api/tasks');
    expect(retry.request.body).toEqual({ title: 'Finish the quarterly report', notes: 'Friday' });
    retry.flush({ id: 'p2', title: 'Finish the quarterly report', notes: 'Friday', done: false, createdAt: 12 });
    await flush();
    expect(text('plan-added')).toBe('Added 1 task. See them');
  });

  it("a repeated title gets its day, and a 409 shows the server's words", async () => {
    write('gym on monday and thursday evening, and call mom');
    await planIt();
    // Gemini's real split (evidence 80): one "Go to the gym" per day
    await answer({ result: { tasks: [
      { title: 'Go to the gym', notes: 'Evening', day: 'Monday' },
      { title: 'Go to the gym', notes: 'Evening', day: 'Thursday' },
      { title: 'Call mom', notes: '', day: 'Anytime' },
    ], alreadyHave: [] } });
    const titles = [...page().querySelectorAll('[data-testid=plan-title]')].map((t) => t.textContent);
    expect(titles).toEqual(['Go to the gym (Monday)', 'Go to the gym (Thursday)', 'Call mom']);

    el<HTMLButtonElement>('plan-add')!.click();
    await flush();
    const first = httpTesting().expectOne('/api/tasks');
    expect(first.request.body).toEqual({ title: 'Go to the gym (Monday)', notes: 'Monday · Evening' });
    first.flush({ id: 'p1', title: 'Go to the gym (Monday)', notes: 'Monday · Evening', done: false, createdAt: 11 });
    await flush();
    const second = httpTesting().expectOne('/api/tasks');
    expect(second.request.body).toEqual({ title: 'Go to the gym (Thursday)', notes: 'Thursday · Evening' });
    second.flush({ message: 'You already have this task.' }, { status: 409, statusText: 'Conflict' });
    await flush();
    expect(text('plan-save-error')).toBe('Saved 1 of 3 tasks. "Go to the gym (Thursday)": You already have this task.');
    expect(text('plan-add')).toBe('Add 2 tasks'); // the saved one is unchecked: a retry will not repeat it
  });
});
