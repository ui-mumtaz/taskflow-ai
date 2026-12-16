import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Title } from '@angular/platform-browser';
import { App } from './app';
import { routes } from './app.routes';
import { TaskStore } from './features/tasks/task-store';
import { answerTaskList, logIn, provideTaskApiTesting } from './features/tasks/task-api.testing';

describe('TaskFlow app shell (Lesson 19.1)', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [App],
      providers: [provideRouter(routes, withComponentInputBinding()), provideTaskApiTesting()],
    });
  });

  const navText = async () => {
    const fixture = TestBed.createComponent(App);
    await fixture.whenStable();
    const nav = (fixture.nativeElement as HTMLElement).querySelector('nav')!;
    return [...nav.querySelectorAll('a, button, span')].map((e) => e.textContent!.trim());
  };

  it('shows only the brand and Log in while logged out', async () => {
    expect(await navText()).toEqual(['TaskFlow', '☾ Dark', 'Log in']);
  });

  it('shows the nav links, the name and Log out once logged in (Lesson 19.6)', async () => {
    logIn();
    expect(await navText()).toEqual(['TaskFlow', 'Tasks', 'Board', 'AI Assistant', 'Plan my week', 'Agents', 'Ana', '☾ Dark', 'Log out']);
  });

  it('redirects / to /tasks, and a guest on to the login page with a returnUrl', async () => {
    await RouterTestingHarness.create('/');
    expect(TestBed.inject(Router).url).toBe('/login?returnUrl=%2Ftasks');
  });

  it('redirects / to /tasks for a logged-in user', async () => {
    logIn();
    await RouterTestingHarness.create('/');
    expect(TestBed.inject(Router).url).toBe('/tasks');
  });

  it('passes the :id from the URL into the input()', async () => {
    logIn();
    TestBed.inject(TaskStore);
    await answerTaskList(); // t1 'Plan the store', t2 'Write the tests'
    const harness = await RouterTestingHarness.create('/tasks/t2');
    expect(harness.routeNativeElement!.querySelector('input')!.value).toBe('Write the tests');
  });

  it('sets the page title from the route', async () => {
    logIn();
    await RouterTestingHarness.create('/board');
    expect(TestBed.inject(Title).getTitle()).toBe('Board · TaskFlow');
  });

  it('unknown URLs get the not-found page, known ones never do', async () => {
    logIn();
    const harness = await RouterTestingHarness.create('/nope');
    expect(harness.routeNativeElement?.textContent).toContain('Page not found');
    await harness.navigateByUrl('/board');
    expect(harness.routeNativeElement?.textContent).not.toContain('Page not found');
  });
});
