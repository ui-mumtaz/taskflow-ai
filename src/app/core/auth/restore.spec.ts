import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { routes } from '../../app.routes';
import { settle, testToken } from '../../features/tasks/task-api.testing';
import { authInterceptor } from './auth.interceptor';
import { AuthService } from './auth.service';
import { TokenStore } from './token-store';

// Lesson 19.8: restore() runs once at startup (provideAppInitializer). Coverage showed it had no tests.
describe('restore(): staying logged in after a reload', () => {
  let http: HttpTestingController;
  let auth: AuthService;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    auth = TestBed.inject(AuthService);
  });

  afterEach(() => http.verify());

  it('does nothing when nothing is saved', async () => {
    await auth.restore();
    expect(auth.isLoggedIn()).toBe(false);
  });

  it('a saved, valid token: asks /me with it, no refresh', async () => {
    const saved = testToken();
    localStorage.setItem('taskflow.token', saved);
    const done = auth.restore();
    const me = http.expectOne('/api/auth/me');
    expect(me.request.headers.get('Authorization')).toBe(`Bearer ${saved}`);
    me.flush({ id: 'u1', name: 'Ana' });
    await done;
    expect(auth.user()).toEqual({ id: 'u1', name: 'Ana' });
  });

  it('a saved, EXPIRED token: one refresh first, then /me with the NEW token', async () => {
    localStorage.setItem('taskflow.token', testToken(1)); // exp = 1 s after 1970
    localStorage.setItem('taskflow.refresh', 'R1');
    const fresh = testToken();
    const done = auth.restore();
    const refresh = http.expectOne('/api/auth/refresh');
    expect(refresh.request.body).toEqual({ refreshToken: 'R1' });
    expect(refresh.request.headers.has('Authorization')).toBe(false);
    refresh.flush({ accessToken: fresh, refreshToken: 'R2' });
    await settle();
    const me = http.expectOne('/api/auth/me');
    expect(me.request.headers.get('Authorization')).toBe(`Bearer ${fresh}`);
    me.flush({ id: 'u1', name: 'Ana' });
    await done;
    expect(auth.isLoggedIn()).toBe(true);
    expect(localStorage.getItem('taskflow.refresh')).toBe('R2');
  });

  it('the refresh fails: logged out, and nothing stays in storage', async () => {
    localStorage.setItem('taskflow.token', testToken(1));
    localStorage.setItem('taskflow.refresh', 'R-old');
    const done = auth.restore();
    http.expectOne('/api/auth/refresh').flush({ message: 'Please log in.' }, { status: 401, statusText: 'Unauthorized' });
    await done;
    expect(auth.isLoggedIn()).toBe(false);
    expect(TestBed.inject(TokenStore).token()).toBeNull();
    expect(localStorage.getItem('taskflow.token')).toBeNull();
    expect(localStorage.getItem('taskflow.refresh')).toBeNull();
  });
});
