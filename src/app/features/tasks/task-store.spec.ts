import { TestBed } from '@angular/core/testing';
import { TaskStore } from './task-store';
import { AuthService } from '../../core/auth/auth.service';
import { SEED, answerTaskList, httpTesting, provideTaskApiTesting, settle, logIn } from './task-api.testing';

describe('TaskStore over HTTP (Lesson 19.5)', () => {
  let store: TaskStore;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: provideTaskApiTesting() });
    logIn(); // Lesson 19.6: the list only loads for a user
    store = TestBed.inject(TaskStore);
  });

  afterEach(() => httpTesting().verify()); // no request left unanswered

  it('loads the list from GET /api/tasks', async () => {
    expect(store.loading()).toBe(true);
    expect(store.tasks()).toEqual([]);
    await answerTaskList();
    expect(store.loading()).toBe(false);
    expect(store.tasks().map((t) => t.title)).toEqual(['Plan the store', 'Write the tests']);
    expect([store.total(), store.openCount(), store.doneCount()]).toEqual([2, 1, 1]);
  });

  it('shows a load error instead of throwing', async () => {
    TestBed.tick();
    httpTesting().expectOne('/api/tasks').flush({ message: 'down' }, { status: 500, statusText: 'Server Error' });
    await settle();
    expect(store.tasks()).toEqual([]); // value() would throw here
    expect(store.loadError()).toBe('Could not load your tasks.');
  });

  it('adds a task with the id the server gives it', async () => {
    await answerTaskList();
    const done = store.add('Ship it');
    const req = httpTesting().expectOne({ method: 'POST', url: '/api/tasks' });
    expect(req.request.body).toEqual({ title: 'Ship it', notes: '' });
    expect(store.total()).toBe(2); // not before the server answers
    req.flush({ id: 't3', title: 'Ship it', notes: '', done: false, createdAt: 3 });
    await done;
    expect(store.tasks().at(-1)!.id).toBe('t3');
  });

  it('toggles at once and keeps it when the server agrees', async () => {
    await answerTaskList();
    store.toggle('t2');
    expect(store.doneCount()).toBe(2); // optimistic: before any answer
    const req = httpTesting().expectOne({ method: 'PATCH', url: '/api/tasks/t2' });
    expect(req.request.body).toEqual({ done: true });
    req.flush({ ...SEED[1], done: true });
    expect(store.doneCount()).toBe(2);
    expect(store.saveError()).toBeNull();
  });

  it('undoes only the failed toggle, and shows the server message', async () => {
    await answerTaskList();
    store.toggle('t2'); // this one will fail
    store.toggle('t1'); // this one will work
    const [first, second] = httpTesting().match({ method: 'PATCH' });
    first.flush({ message: 'The server could not save that.' }, { status: 500, statusText: 'Server Error' });
    second.flush({ ...SEED[0], done: false });
    expect(store.tasks().map((t) => t.done)).toEqual([false, false]); // t1's change survives
    expect(store.saveError()).toBe('The server could not save that.');
  });

  it('puts a task back where it was when the delete fails', async () => {
    await answerTaskList();
    store.remove('t1');
    expect(store.tasks().map((t) => t.id)).toEqual(['t2']);
    httpTesting().expectOne({ method: 'DELETE', url: '/api/tasks/t1' }).flush(null, { status: 500, statusText: 'Server Error' });
    expect(store.tasks().map((t) => t.id)).toEqual(['t1', 't2']);
    expect(store.saveError()).toBe('Could not delete "Plan the store".');
  });

  it('finds titles that are already taken (case and spaces ignored)', async () => {
    await answerTaskList();
    expect(store.hasTitle('  write THE tests ')).toBe(true);
    expect(store.hasTitle('Write the tests', 't2')).toBe(false); // its own title
  });

  it('forgets the list on logout and loads the list of the next user (Lesson 19.6)', async () => {
    await answerTaskList();
    TestBed.inject(AuthService).logout();
    TestBed.tick();
    expect(store.tasks()).toEqual([]);                     // no user: no request, nothing shown
    httpTesting().expectNone('/api/tasks');
    logIn({ id: 'u2', name: 'Ben' });
    await answerTaskList([{ id: 't4', title: 'Book the team lunch', notes: '', done: false, createdAt: 4 }]);
    expect(store.tasks().map((t) => t.title)).toEqual(['Book the team lunch']);
  });
});
