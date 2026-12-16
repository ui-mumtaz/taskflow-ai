import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { firstValueFrom } from 'rxjs';
import { routes } from '../../app.routes';
import { settle, testToken } from '../../features/tasks/task-api.testing';
import { authInterceptor } from './auth.interceptor';
import { AuthService } from './auth.service';
import { TokenStore, isOurApi } from './token-store';

describe('TaskFlow auth (Lesson 19.6)', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes, withComponentInputBinding()),
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
      ],
    });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('knows our API by its relative path', () => {
    expect(isOurApi('/api/tasks')).toBe(true);
    expect(isOurApi('/api')).toBe(true);
    expect(isOurApi('/apix/tasks')).toBe(false);
    expect(isOurApi('/ai/plan-week')).toBe(true); // Lesson 3.2: the AI server reads tasks with the user's token
    expect(isOurApi('/aix/plan-week')).toBe(false);
    expect(isOurApi('https://example.com/api/tasks')).toBe(false);
  });

  it('sends the token to /api, and never to another site', () => {
    TestBed.inject(TokenStore).token.set('T1');
    const client = TestBed.inject(HttpClient);
    client.get('/api/tasks').subscribe();
    client.get('https://example.com/data').subscribe();
    expect(http.expectOne('/api/tasks').request.headers.get('Authorization')).toBe('Bearer T1');
    expect(http.expectOne('https://example.com/data').request.headers.has('Authorization')).toBe(false);
  });

  it('sends the token to our AI server too (Lesson 3.2: it reads your tasks with it)', () => {
    TestBed.inject(TokenStore).token.set('T1');
    TestBed.inject(HttpClient).post('/ai/plan-week', { data: { text: 'call mom this weekend' } }).subscribe();
    expect(http.expectOne('/ai/plan-week').request.headers.get('Authorization')).toBe('Bearer T1');
  });

  it('logs in: tokens first, then /me with the new token', async () => {
    const auth = TestBed.inject(AuthService);
    const done = auth.login('ana', 'taskflow-ana');
    http.expectOne('/api/auth/login').flush({ accessToken: 'A1', refreshToken: 'R1' });
    await settle();
    const me = http.expectOne('/api/auth/me');
    expect(me.request.headers.get('Authorization')).toBe('Bearer A1');
    me.flush({ id: 'u1', name: 'Ana' });
    await done;
    expect(auth.user()).toEqual({ id: 'u1', name: 'Ana' });
    expect(localStorage.getItem('taskflow.refresh')).toBe('R1');
  });

  it('a 401 → one refresh → the same request again with the NEW token', async () => {
    TestBed.inject(TokenStore).token.set('OLD');
    localStorage.setItem('taskflow.refresh', 'R1');
    const answer = firstValueFrom(TestBed.inject(HttpClient).get<string[]>('/api/tasks'));
    http.expectOne('/api/tasks').flush({ message: 'Please log in.' }, { status: 401, statusText: 'Unauthorized' });
    const refresh = http.expectOne('/api/auth/refresh');
    expect(refresh.request.headers.has('Authorization')).toBe(false);   // SKIP_AUTH
    refresh.flush({ accessToken: 'NEW', refreshToken: 'R2' });
    await settle();
    const again = http.expectOne('/api/tasks');
    expect(again.request.headers.get('Authorization')).toBe('Bearer NEW');
    again.flush(['ok']);
    expect(await answer).toEqual(['ok']);
  });

  it('sends a guest to /login with a returnUrl, and back there after login', async () => {
    const harness = await RouterTestingHarness.create('/tasks?filter=open');
    const router = TestBed.inject(Router);
    expect(router.url).toBe('/login?returnUrl=%2Ftasks%3Ffilter%3Dopen');
    TestBed.inject(TokenStore).token.set(testToken());
    TestBed.inject(AuthService).signInAs({ id: 'u1', name: 'Ana' });
    await harness.navigateByUrl('/');                                          // leave the login page first
    http.match('/api/tasks').forEach((r) => r.flush([]));
    await harness.navigateByUrl('/login?returnUrl=%2Ftasks%3Ffilter%3Dopen');   // guestGuard sends Ana on
    expect(router.url).toBe('/tasks?filter=open');
    await settle();
  });

  it('shows the server message when the password is wrong', async () => {
    const harness = await RouterTestingHarness.create('/login');
    const el = harness.routeNativeElement!;
    const [user, pass] = [...el.querySelectorAll('input')];
    user.value = 'ana';
    user.dispatchEvent(new Event('input'));
    pass.value = 'nope';
    pass.dispatchEvent(new Event('input'));
    el.querySelector('button')!.click();
    http.expectOne('/api/auth/login').flush({ message: 'Wrong username or password.' }, { status: 401, statusText: 'Unauthorized' });
    await settle();
    harness.detectChanges();
    expect(el.querySelector('[data-testid=login-error]')?.textContent?.trim()).toBe('Wrong username or password.');
    expect(TestBed.inject(AuthService).isLoggedIn()).toBe(false);
  });
});
