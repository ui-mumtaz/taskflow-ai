import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { httpTesting, logIn, provideTaskApiTesting } from '../tasks/task-api.testing';

describe('Agent access (AI 4.1: a read-only key for the MCP server)', () => {
  let harness: RouterTestingHarness;
  const el = <T extends Element>(id: string) => harness.routeNativeElement!.querySelector(`[data-testid=${id}]`) as T | null;
  const text = (id: string) => el(id)?.textContent?.replace(/\s+/g, ' ').trim();
  const flush = async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r));
    harness.detectChanges();
  };

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [provideRouter(routes), provideTaskApiTesting()] });
    logIn();
    harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/agents');
  });
  afterEach(() => httpTesting().verify());

  it('asks for a read-only key and shows it once', async () => {
    el<HTMLButtonElement>('agent-create')!.click();
    const req = httpTesting().expectOne({ method: 'POST', url: '/api/auth/agent-tokens' });
    expect(req.request.body).toEqual({ scope: 'read' });
    req.flush({ agentToken: 'tfa_TEST', scope: 'read' }, { status: 201, statusText: 'Created' });
    await flush();
    expect(text('agent-key')).toContain('you will not see this key again');
    expect(el('agent-key')!.querySelector('code')!.textContent).toBe('tfa_TEST');
  });

  it('revokes every key and hides the one on screen', async () => {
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
    el<HTMLButtonElement>('agent-create')!.click();
    httpTesting().expectOne('/api/auth/agent-tokens')
      .flush({ message: 'Only read-only agent tokens exist so far.' }, { status: 400, statusText: 'Bad Request' });
    await flush();
    expect(el('agent-key')).toBeNull();
    expect(text('agent-status')).toBe('Only read-only agent tokens exist so far.');
  });
});
