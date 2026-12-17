import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TaskStore } from '../tasks/task-store';
import { answerTaskList, httpTesting, logIn, provideTaskApiTesting } from '../tasks/task-api.testing';
import { PHOTO_SHRINKER, PhotoShrinker } from './photo';
import { PhotoTasks } from './photo-tasks';

/** A fake shrinker: no canvas, no decoding. It hands back whatever JPEG the test sets. */
class FakeShrinker implements PhotoShrinker {
  error?: Error;
  photo = new Blob([new Uint8Array(180_000)], { type: 'image/jpeg' });
  received?: Blob;
  async shrink(file: Blob): Promise<Blob> {
    this.received = file;
    if (this.error) throw this.error;
    return this.photo;
  }
}

/** The shape of Gemini's answer for a whiteboard with 5 notes: one crossed out, one smudged. */
const REPLY = {
  result: {
    seen: ['Call the plumber Thursday', 'Book flights to Lisbon', 'Return library books (crossed out)', 'Renew car insurance'],
    unreadable: 1,
    tasks: [
      { title: 'Call the plumber', notes: '', day: 'Thursday' },
      { title: 'Book flights to Lisbon', notes: '', day: 'Anytime' },
      { title: 'Renew car insurance', notes: '', day: 'Anytime' },
    ],
  },
};

describe('PhotoTasks (Lesson 5.2: a photo of your notes)', () => {
  let fixture: ComponentFixture<PhotoTasks>;
  let shrinker: FakeShrinker;
  const el = <T extends Element>(id: string) => fixture.nativeElement.querySelector(`[data-testid=${id}]`) as T | null;
  const text = (id: string) => el(id)?.textContent?.replace(/\s+/g, ' ').trim();
  const all = (id: string) => [...fixture.nativeElement.querySelectorAll(`[data-testid=${id}]`)] as HTMLElement[];
  const flush = async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r));
    fixture.detectChanges();
  };
  const original = new File([new Uint8Array(3_400_000)], 'IMG_2041.jpg', { type: 'image/jpeg' }); // a phone photo
  const pickPhoto = async (file: File = original) => {
    const input = el<HTMLInputElement>('photo-input')!;
    Object.defineProperty(input, 'files', { value: [file], configurable: true }); // what the file picker would fill in
    input.dispatchEvent(new Event('change'));
    await flush();
  };
  const photoRequest = () => httpTesting().expectOne({ method: 'POST', url: '/ai/photo-tasks' });

  beforeEach(async () => {
    shrinker = new FakeShrinker();
    Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:photo-1'), revokeObjectURL: vi.fn() }); // jsdom has neither
    TestBed.configureTestingModule({ providers: [provideTaskApiTesting(), { provide: PHOTO_SHRINKER, useValue: shrinker }] });
    logIn();
    TestBed.inject(TaskStore);
    await answerTaskList();
    fixture = TestBed.createComponent(PhotoTasks);
    fixture.detectChanges();
  });
  afterEach(() => httpTesting().verify());

  it('sends the SHRUNK photo, shows what Gemini read and what it could not, and adds a task only on your click', async () => {
    await pickPhoto();
    expect(shrinker.received).toBe(original);
    const req = photoRequest();
    expect(req.request.body).toBe(shrinker.photo); // 180 kB, not the 3.4 MB original
    expect(el<HTMLImageElement>('photo-preview')!.getAttribute('src')).toBe('blob:photo-1');
    expect(text('photo')).toContain('✨ Reading your notes…');
    req.flush(REPLY);
    await flush();

    expect(text('photo-seen')).toContain('Call the plumber Thursday · Book flights to Lisbon');
    expect(text('photo-unreadable')).toBe("1 note I couldn't read: add it yourself.");
    expect(all('photo-task').map((li) => li.querySelector('span')!.textContent!.trim()))
      .toEqual(['Call the plumber', 'Book flights to Lisbon', 'Renew car insurance']);
    httpTesting().expectNone('/api/tasks'); // nothing added yet

    all('photo-add')[0].click();
    const add = httpTesting().expectOne({ method: 'POST', url: '/api/tasks' });
    expect(add.request.body).toEqual({ title: 'Call the plumber', notes: 'Thursday' });
    add.flush({ id: 't3', title: 'Call the plumber', notes: 'Thursday', done: false, createdAt: 3 });
    await flush();
    expect(all('photo-added').length).toBe(1);
    expect(all('photo-add').length).toBe(2);
  });

  it('explains a file the browser cannot open as a photo, and sends nothing', async () => {
    shrinker.error = new DOMException('The source image could not be decoded.', 'InvalidStateError') as unknown as Error;
    await pickPhoto(new File(['%PDF-1.7'], 'notes.jpg', { type: 'image/jpeg' }));
    expect(text('photo-error')).toBe('This browser cannot open that file as a photo. Try a JPEG or PNG.');
    httpTesting().expectNone('/ai/photo-tasks');
  });

  it('says so when the photo has no task in it, and shows no unreadable line for 0', async () => {
    await pickPhoto();
    photoRequest().flush({ result: { seen: ['Have a great weekend!'], unreadable: 0, tasks: [] } });
    await flush();
    expect(text('photo-none')).toBe('No task in that photo.');
    expect(el('photo-unreadable')).toBeNull();
  });

  it("shows the server's own words for a 413", async () => {
    await pickPhoto();
    photoRequest().flush({ error: { status: 'INVALID_ARGUMENT', message: 'That photo is too big. Send one under 2 MB.' } }, { status: 413, statusText: 'Payload Too Large' });
    await flush();
    expect(text('photo-error')).toBe('That photo is too big. Send one under 2 MB.');
  });

  it('says so when the server stopped waiting for the model (504)', async () => {
    await pickPhoto();
    photoRequest().flush({ error: { status: 'DEADLINE_EXCEEDED' } }, { status: 504, statusText: 'Gateway Timeout' });
    await flush();
    expect(text('photo-error')).toBe('TaskFlow AI took too long to answer. Try again.');
  });

  it('lets go of the photo in memory when you leave the page', async () => {
    await pickPhoto();
    photoRequest().flush(REPLY);
    await flush();
    fixture.destroy();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:photo-1');
  });
});
