import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { httpTesting, logIn, provideTaskApiTesting, SEED } from '../tasks/task-api.testing';
import { TaskStore } from '../tasks/task-store';
import { Proposal } from './agents-page';

describe('Agent access (AI 4.1 keys, AI 4.2 approvals)', () => {
  let harness: RouterTestingHarness;
  const el = <T extends Element>(id: string) => harness.routeNativeElement!.querySelector(`[data-testid=${id}]`) as T | null;
  const text = (id: string) => el(id)?.textContent?.replace(/\s+/g, ' ').trim();
  const flush = async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r));
    harness.detectChanges();
  };
  const ADD: Proposal = { id: 'p1', action: 'add', title: 'Renew my passport', notes: 'Friday', status: 'pending' };
  const DONE: Proposal = { id: 'p2', action: 'done', taskId: 't2', title: 'Write the tests', status: 'pending' };
  /** The page's GET /api/proposals (and the task store's GET /api/tasks) answered. */
  const answerLists = async (proposals: Proposal[]) => {
    TestBed.tick();
    httpTesting().expectOne({ method: 'GET', url: '/api/proposals' }).flush(proposals);
    httpTesting().match('/api/tasks').forEach((r) => r.flush(SEED));
    await flush();
  };

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [provideRouter(routes), provideTaskApiTesting()] });
    logIn();
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/agents');
  });
  afterEach(() => httpTesting().verify());

  it('asks for a read-only key and shows it once', async () => {
    await answerLists([]);
    el<HTMLButtonElement>('agent-create')!.click();
    const req = httpTesting().expectOne({ method: 'POST', url: '/api/auth/agent-tokens' });
    expect(req.request.body).toEqual({ scope: 'read' });
    req.flush({ agentToken: 'tfa_TEST', scope: 'read' }, { status: 201, statusText: 'Created' });
    await flush();
    expect(text('agent-key')).toContain('you will not see this key again');
    expect(el('agent-key')!.querySelector('code')!.textContent).toBe('tfa_TEST');
  });

  it('asks for a propose key with the other button', async () => {
    await answerLists([]);
    el<HTMLButtonElement>('agent-create-propose')!.click();
    const req = httpTesting().expectOne({ method: 'POST', url: '/api/auth/agent-tokens' });
    expect(req.request.body).toEqual({ scope: 'propose' });
    req.flush({ agentToken: 'tfa_PROPOSE', scope: 'propose' }, { status: 201, statusText: 'Created' });
    await flush();
    expect(el('agent-key')!.querySelector('code')!.textContent).toBe('tfa_PROPOSE');
  });

  it('revokes every key and hides the one on screen', async () => {
    await answerLists([]);
    el<HTMLButtonElement>('agent-create')!.click();
    httpTesting().expectOne('/api/auth/agent-tokens').flush({ agentToken: 'tfa_TEST', scope: 'read' });
    await flush();

    el<HTMLButtonElement>('agent-revoke')!.click();
    httpTesting().expectOne({ method: 'DELETE', url: '/api/auth/agent-tokens' }).flush({ revoked: 2 });
    await flush();
    expect(el('agent-key')).toBeNull();
    expect(text('agent-status')).toBe('Revoked 2 keys. Agents using them lose access now.');
  });

  it("shows the server's own words when it says no", async () => {
    await answerLists([]);
    el<HTMLButtonElement>('agent-create')!.click();
    httpTesting().expectOne('/api/auth/agent-tokens')
      .flush({ message: 'An agent token is "read" or "propose".' }, { status: 400, statusText: 'Bad Request' });
    await flush();
    expect(el('agent-key')).toBeNull();
    expect(text('agent-status')).toBe('An agent token is "read" or "propose".');
  });

  it('says so when nothing is waiting', async () => {
    await answerLists([]);
    expect(text('proposals-empty')).toContain('Nothing is waiting');
  });

  it('approves a new task: the server adds it, the task list gets it, the proposal leaves', async () => {
    await answerLists([ADD, DONE]);
    expect(text('proposal-p1')).toContain('Add task: Renew my passport');
    expect(text('proposal-p2')).toContain('Mark done: Write the tests');

    el<HTMLButtonElement>('approve-p1')!.click();
    const task = { id: 't3', title: 'Renew my passport', notes: 'Friday', done: false, createdAt: 3 };
    httpTesting().expectOne({ method: 'POST', url: '/api/proposals/p1/approve' }).flush({ proposal: { ...ADD, status: 'approved' }, task });
    await flush();
    httpTesting().expectOne({ method: 'GET', url: '/api/proposals' }).flush([DONE]);
    await flush();

    expect(text('agent-status')).toBe('Approved: added “Renew my passport”.');
    expect(el('proposal-p1')).toBeNull();
    expect(TestBed.inject(TaskStore).tasks().map((t) => t.id)).toEqual(['t1', 't2', 't3']);
  });

  it('rejects a change: nothing changes in the task list', async () => {
    await answerLists([DONE]);
    el<HTMLButtonElement>('reject-p2')!.click();
    httpTesting().expectOne({ method: 'POST', url: '/api/proposals/p2/reject' }).flush({ proposal: { ...DONE, status: 'rejected' }, task: null });
    await flush();
    httpTesting().expectOne('/api/proposals').flush([]);
    await flush();

    expect(text('agent-status')).toBe('Rejected: nothing changed.');
    expect(TestBed.inject(TaskStore).tasks().find((t) => t.id === 't2')!.done).toBe(false);
  });

  it('shows why a decision failed, and reloads what is still waiting', async () => {
    await answerLists([ADD]);
    el<HTMLButtonElement>('approve-p1')!.click();
    httpTesting().expectOne('/api/proposals/p1/approve')
      .flush({ message: 'This proposal was already rejected.' }, { status: 409, statusText: 'Conflict' });
    await flush();
    httpTesting().expectOne('/api/proposals').flush([]);
    await flush();
    expect(text('agent-status')).toBe('This proposal was already rejected.');
    expect(text('proposals-empty')).toContain('Nothing is waiting');
  });
});
