import { TestBed } from '@angular/core/testing';
import { Location } from '@angular/common';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { TaskStore } from './task-store';
import { answerTaskList, httpTesting, provideTaskApiTesting, settle, logIn } from './task-api.testing';

describe('Task forms over HTTP', () => {
  let harness: RouterTestingHarness;
  let store: TaskStore;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes, withComponentInputBinding()), provideTaskApiTesting()],
    });
    logIn(); // Lesson 19.6: the list only loads for a user
    store = TestBed.inject(TaskStore);
    await answerTaskList(); // 'Plan the store' (t1) + 'Write the tests' (t2)
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => httpTesting().verify());

  const el = () => harness.routeNativeElement!;
  const errors = () => [...el().querySelectorAll('[data-testid=title-error]')].map((p) => p.textContent!.trim());

  async function type(selector: string, value: string) {
    const field = el().querySelector<HTMLInputElement>(selector)!;
    field.value = value;
    field.dispatchEvent(new Event('input'));
    await harness.fixture.whenStable();
  }

  /** Clicks the form's button. Don't wait for "stable" here: the request is still open. */
  function clickSubmit(formTestId: string) {
    el().querySelector<HTMLButtonElement>(`[data-testid=${formTestId}] button`)!.click();
    harness.fixture.detectChanges();
  }

  it('adds a task after the server answers, then clears the field', async () => {
    await harness.navigateByUrl('/tasks');
    await type('[data-testid=add-form] input', 'Ship the API');
    clickSubmit('add-form');
    const req = httpTesting().expectOne({ method: 'POST', url: '/api/tasks' });
    expect(el().querySelector('[data-testid=add-form] button')!.textContent!.trim()).toBe('Adding…');
    req.flush({ id: 't3', title: 'Ship the API', notes: '', done: false, createdAt: 3 });
    await settle();
    expect(store.tasks().map((t) => t.id)).toEqual(['t1', 't2', 't3']);
    expect(el().querySelector<HTMLInputElement>('[data-testid=add-form] input')!.value).toBe('');
    expect(errors()).toEqual([]);
  });

  it('shows the server error (409) under the field', async () => {
    await harness.navigateByUrl('/tasks');
    await type('[data-testid=add-form] input', 'Added in another tab');
    clickSubmit('add-form');
    httpTesting().expectOne('/api/tasks')
      .flush({ message: 'You already have this task.' }, { status: 409, statusText: 'Conflict' });
    await settle();
    expect(errors()).toEqual(['You already have this task.']);
    expect(store.total()).toBe(2);
  });

  it('saves an edit through PATCH, then goes back to the list', async () => {
    await harness.navigateByUrl('/tasks/t2');
    await type('[data-testid=edit-form] textarea', 'Cover the API.');
    clickSubmit('edit-form');
    const req = httpTesting().expectOne({ method: 'PATCH', url: '/api/tasks/t2' });
    expect(req.request.body).toEqual({ title: 'Write the tests', notes: 'Cover the API.' });
    req.flush({ id: 't2', title: 'Write the tests', notes: 'Cover the API.', done: false, createdAt: 2 });
    await settle();
    expect(store.tasks()[1].notes).toBe('Cover the API.');
    expect(TestBed.inject(Location).path()).toBe('/tasks');
  });

  it('shows "Task not found" for an unknown id', async () => {
    await harness.navigateByUrl('/tasks/nope');
    expect(el().querySelector('h1')!.textContent).toBe('Task not found');
  });
});
