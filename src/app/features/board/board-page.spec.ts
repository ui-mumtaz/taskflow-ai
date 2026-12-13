import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { answerTaskList, httpTesting, logIn, provideTaskApiTesting, settle } from '../tasks/task-api.testing';

describe('BoardPage (Lesson 19.7)', () => {
  let page: HTMLElement;
  const column = (id: 'open' | 'done') =>
    [...page.querySelectorAll(`[data-testid="column-${id}"] li span`)].map((e) => e.textContent!.trim());

  beforeEach(async () => {
    TestBed.configureTestingModule({ providers: [provideRouter(routes), provideTaskApiTesting()] });
    logIn();
    const harness = await RouterTestingHarness.create('/board');
    await answerTaskList(); // t1 'Plan the store' (done), t2 'Write the tests' (open)
    page = harness.routeNativeElement!;
    document.body.appendChild(harness.fixture.nativeElement); // focus only works in the document
  });

  afterEach(() => document.body.replaceChildren());

  it('shows each task in its column', () => {
    expect(column('open')).toEqual(['Write the tests']);
    expect(column('done')).toEqual(['Plan the store']);
  });

  it('moves a task with the keyboard button, saves it and announces it', async () => {
    page.querySelector<HTMLButtonElement>('[aria-label="Move Write the tests to Done"]')!.click();
    await settle();
    expect(column('done')).toEqual(['Plan the store', 'Write the tests']);
    expect(page.querySelector('[data-testid="announcer"]')!.textContent!.trim()).toBe('Moved Write the tests to Done.');
    const req = httpTesting().expectOne({ method: 'PATCH', url: '/api/tasks/t2' });
    expect(req.request.body).toEqual({ done: true });
  });

  it('keeps keyboard focus on the moved card', async () => {
    page.querySelector<HTMLButtonElement>('[aria-label="Move Write the tests to Done"]')!.focus();
    (document.activeElement as HTMLButtonElement).click();
    await settle();
    expect(document.activeElement!.getAttribute('aria-label')).toBe('Move Write the tests to Open');
  });

  it('moves it back to Open when the server says no', async () => {
    page.querySelector<HTMLButtonElement>('[aria-label="Move Write the tests to Done"]')!.click();
    httpTesting().expectOne('/api/tasks/t2').flush({ message: 'Task is locked' }, { status: 409, statusText: 'Conflict' });
    await settle();
    expect(column('open')).toEqual(['Write the tests']);
    expect(page.querySelector('[data-testid="save-error"]')!.textContent!.trim()).toBe('Task is locked');
  });
});
