import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TaskStore } from '../tasks/task-store';
import { answerTaskList, httpTesting, logIn, provideTaskApiTesting } from '../tasks/task-api.testing';
import { AgentInbox } from './agent-inbox';
import { AgentRequests } from './agent-requests';

type Tool = { name: string; annotations?: Record<string, boolean>; execute: (input: object, opts: { signal: AbortSignal }) => unknown };

/** A fake browser: jsdom has no document.modelContext. It keeps what the page registers, like Chrome does. */
class FakeModelContext {
  tools = new Map<string, Tool>();
  async registerTool(tool: Tool, { signal }: { signal: AbortSignal }) {
    this.tools.set(tool.name, tool);
    signal.addEventListener('abort', () => this.tools.delete(tool.name));
  }
  /** What an agent does: call a tool and wait for its answer. */
  run(name: string, input: object = {}, signal = new AbortController().signal) {
    return Promise.resolve(this.tools.get(name)!.execute(input, { signal })) as Promise<string>;
  }
}

describe('AgentRequests (Lesson 5.3: WebMCP tools, and you approve every change)', () => {
  let fixture: ComponentFixture<AgentRequests>;
  let browser: FakeModelContext;
  const all = (id: string) => [...fixture.nativeElement.querySelectorAll(`[data-testid=${id}]`)] as HTMLElement[];
  const text = (id: string) => all(id).map((e) => e.textContent!.replace(/\s+/g, ' ').trim());
  const flush = async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r));
    fixture.detectChanges();
  };

  beforeEach(async () => {
    browser = new FakeModelContext();
    Object.defineProperty(document, 'modelContext', { value: browser, configurable: true });
    TestBed.configureTestingModule({ providers: [provideTaskApiTesting()] });
    logIn();
    TestBed.inject(TaskStore);
    await answerTaskList();
    fixture = TestBed.createComponent(AgentRequests);
    fixture.detectChanges();
    await flush();
  });
  afterEach(() => {
    httpTesting().verify();
    delete (document as { modelContext?: unknown }).modelContext;
  });

  it('offers three tools: only list_tasks is read-only, and its text is marked untrusted', () => {
    expect([...browser.tools.keys()]).toEqual(['list_tasks', 'propose_add_task', 'propose_complete_task']);
    expect(browser.tools.get('list_tasks')!.annotations).toEqual({ readOnlyHint: true, untrustedContentHint: true });
    expect(browser.tools.get('propose_add_task')!.annotations).toBeUndefined();
  });

  it('list_tasks reads the store: no request, no change', async () => {
    const out = JSON.parse(await browser.run('list_tasks'));
    expect(out).toEqual([
      { id: 't1', title: 'Plan the store', notes: '', done: true },
      { id: 't2', title: 'Write the tests', notes: '', done: false },
    ]);
    httpTesting().expectNone(() => true);
  });

  it('propose_add_task waits for Approve, and only then adds the task', async () => {
    const answer = browser.run('propose_add_task', { title: '  Renew my passport ', notes: 'Friday' });
    await flush();
    expect(text('agent-request-text')).toEqual(['Add the task Renew my passport · Friday']);
    httpTesting().expectNone('/api/tasks'); // asked, not added

    all('agent-approve')[0].click();
    await flush();
    const req = httpTesting().expectOne({ method: 'POST', url: '/api/tasks' });
    expect(req.request.body).toEqual({ title: 'Renew my passport', notes: 'Friday' });
    req.flush({ id: 't3', title: 'Renew my passport', notes: 'Friday', done: false, createdAt: 3 });
    expect(await answer).toBe('The user approved. Added "Renew my passport" (t3).');
    await flush();
    expect(all('agent-request')).toHaveLength(0);
  });

  it('No means nothing changes, and the agent is told so', async () => {
    const answer = browser.run('propose_complete_task', { id: 't2' });
    await flush();
    expect(text('agent-request-text')).toEqual(['Mark Write the tests as done']);
    all('agent-reject')[0].click();
    expect(await answer).toBe('The user said no. Nothing changed.');
    httpTesting().expectNone(() => true);
  });

  it('propose_complete_task marks it done after Approve, and says what really happened', async () => {
    const answer = browser.run('propose_complete_task', { id: 't2' });
    await flush();
    all('agent-approve')[0].click();
    await flush();
    const req = httpTesting().expectOne({ method: 'PATCH', url: '/api/tasks/t2' });
    expect(req.request.body).toEqual({ done: true });
    req.flush({ message: 'Database is busy.' }, { status: 503, statusText: 'Service Unavailable' });
    expect(await answer).toBe('The user approved, but saving failed: Database is busy.');
  });

  it('refuses bad input, a task you already have, an unknown id and a task already done, without asking you', async () => {
    expect(await browser.run('propose_add_task', { title: '' })).toBe('Not proposed: send a title of 1 to 80 characters, and notes under 200.');
    expect(await browser.run('propose_add_task', { title: 'x'.repeat(81) })).toContain('Not proposed');
    expect(await browser.run('propose_add_task', { title: 'write the TESTS' })).toBe('Not proposed: the user already has "Write the tests" (t2).');
    expect(await browser.run('propose_complete_task', { id: 't9' })).toBe('No task has the id "t9". Call list_tasks for the ids.');
    expect(await browser.run('propose_complete_task', { id: 't1' })).toBe('"Plan the store" is already done.');
    await flush();
    expect(all('agent-request')).toHaveLength(0);
  });

  it('shows an agent title as text, never as HTML', async () => {
    void browser.run('propose_add_task', { title: '<img src=x onerror=alert(1)>' });
    await flush();
    expect(fixture.nativeElement.querySelector('img')).toBeNull();
    expect(text('agent-request-text')).toEqual(['Add the task <img src=x onerror=alert(1)>']);
    all('agent-reject')[0].click();
  });

  it('takes the request away when the agent cancels, or when nobody answers in time', async () => {
    const agent = new AbortController();
    const answer = browser.run('propose_add_task', { title: 'Buy milk' }, agent.signal);
    await flush();
    expect(all('agent-request')).toHaveLength(1);
    agent.abort();
    expect(await answer).toBe('Cancelled. Nothing changed.');
    await flush();
    expect(all('agent-request')).toHaveLength(0);

    const inbox = TestBed.inject(AgentInbox);
    expect(await inbox.ask({ kind: 'add', title: 'Buy eggs', notes: '' }, new AbortController().signal, 20)).toBe('timeout');
  });

  it('unregisters every tool when the box is destroyed (you left the page or logged out), and cancels a waiting request', async () => {
    const answer = browser.run('propose_add_task', { title: 'Buy milk' });
    await flush();
    fixture.destroy();
    expect(browser.tools.size).toBe(0);
    expect(await answer).toBe('Cancelled. Nothing changed.');
    expect(TestBed.inject(AgentInbox).requests()).toEqual([]);
  });
});
