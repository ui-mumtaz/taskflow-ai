import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { TaskStore } from './task-store';
import { answerTaskList, httpTesting, provideTaskApiTesting, logIn } from './task-api.testing';

describe('TaskListPage', () => {
  let harness: RouterTestingHarness;
  let store: TaskStore;

  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter(routes, withComponentInputBinding()), provideTaskApiTesting()],
    });
    logIn(); // Lesson 19.6: the list only loads for a user
    store = TestBed.inject(TaskStore);
    await answerTaskList(); // 'Plan the store' (done) + 'Write the tests'
    harness = await RouterTestingHarness.create();
  });

  const titles = () =>
    [...harness.routeNativeElement!.querySelectorAll('li a')].map((a) => a.textContent!.trim());

  it('shows every task without a filter', async () => {
    await harness.navigateByUrl('/tasks');
    expect(titles()).toEqual(['Plan the store', 'Write the tests']);
  });

  it('shows only open tasks for ?filter=open', async () => {
    await harness.navigateByUrl('/tasks?filter=open');
    expect(titles()).toEqual(['Write the tests']);
  });

  it('falls back to all for an unknown filter', async () => {
    await harness.navigateByUrl('/tasks?filter=banana');
    expect(titles().length).toBe(2);
  });

  it('toggles a task once when its checkbox changes', async () => {
    await harness.navigateByUrl('/tasks');
    const box = harness.routeNativeElement!.querySelectorAll('li input')[1] as HTMLInputElement;
    box.click();
    expect(store.doneCount()).toBe(2);
    httpTesting().expectOne({ method: 'PATCH', url: '/api/tasks/t2' }).flush({});
  });

  it('removes a task with its Delete button', async () => {
    await harness.navigateByUrl('/tasks');
    (harness.routeNativeElement!.querySelector('li button') as HTMLButtonElement).click();
    expect(store.total()).toBe(1);
    httpTesting().expectOne({ method: 'DELETE', url: '/api/tasks/t1' }).flush(null);
  });
});
