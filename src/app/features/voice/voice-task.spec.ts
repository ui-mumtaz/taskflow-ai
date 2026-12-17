import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TaskStore } from '../tasks/task-store';
import { answerTaskList, httpTesting, logIn, provideTaskApiTesting } from '../tasks/task-api.testing';
import { VOICE_RECORDER, VoiceRecorder } from './recorder';
import { VoiceTask } from './voice-task';

/** A fake microphone: no browser prompt, no MediaRecorder. It hands back whatever recording the test sets. */
class FakeRecorder implements VoiceRecorder {
  startError?: DOMException;
  stopError?: Error;
  recording = new Blob([new Uint8Array(32_044)], { type: 'audio/wav' }); // 1 s of 16 kHz WAV
  cancelled = 0;
  async start(): Promise<void> {
    if (this.startError) throw this.startError;
  }
  async stop(): Promise<Blob> {
    if (this.stopError) throw this.stopError;
    return this.recording;
  }
  cancel(): void {
    this.cancelled++;
  }
}

/** The shape of Gemini's answer for "Okay, so, I need to buy milk and eggs. Oh, and on Saturday, take the car in for its service." */
const REPLY = {
  result: {
    heard: 'Okay, so, I need to buy milk and eggs. Oh, and on Saturday, take the car in for its service.',
    tasks: [
      { title: 'Buy milk and eggs', notes: '', day: 'Anytime' },
      { title: 'Take the car in for its service', notes: '', day: 'Saturday' },
    ],
  },
};

describe('VoiceTask (Lesson 5.1: speak a task)', () => {
  let fixture: ComponentFixture<VoiceTask>;
  let mic: FakeRecorder;
  const el = <T extends Element>(id: string) => fixture.nativeElement.querySelector(`[data-testid=${id}]`) as T | null;
  const text = (id: string) => el(id)?.textContent?.replace(/\s+/g, ' ').trim();
  const all = (id: string) => [...fixture.nativeElement.querySelectorAll(`[data-testid=${id}]`)] as HTMLElement[];
  const flush = async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r));
    fixture.detectChanges();
  };
  const speak = async () => {
    el<HTMLButtonElement>('voice-start')!.click();
    await flush();
    el<HTMLButtonElement>('voice-stop')!.click();
    await flush();
  };
  const voiceRequest = () => httpTesting().expectOne({ method: 'POST', url: '/ai/voice-task' });

  beforeEach(async () => {
    mic = new FakeRecorder();
    TestBed.configureTestingModule({
      providers: [provideTaskApiTesting(), { provide: VOICE_RECORDER, useValue: () => mic }],
    });
    logIn();
    TestBed.inject(TaskStore);
    await answerTaskList();
    fixture = TestBed.createComponent(VoiceTask);
    fixture.detectChanges();
  });
  afterEach(() => httpTesting().verify());

  it('sends the recording as it is, shows what Gemini heard, and adds a task only on your click', async () => {
    await speak();
    const req = voiceRequest();
    expect(req.request.body).toBe(mic.recording); // the Blob itself: no JSON, no base64
    expect(text('voice-thinking')).toBe('✨ Listening…');
    req.flush(REPLY);
    await flush();

    expect(text('voice-heard')).toContain('buy milk and eggs');
    expect(all('voice-task').map((li) => [...li.querySelectorAll('span')].map((s) => s.textContent!.trim())))
      .toEqual([['Buy milk and eggs'], ['Take the car in for its service', '· Saturday']]);
    httpTesting().expectNone('/api/tasks'); // nothing added yet

    all('voice-add')[1].click();
    const add = httpTesting().expectOne({ method: 'POST', url: '/api/tasks' });
    expect(add.request.body).toEqual({ title: 'Take the car in for its service', notes: 'Saturday' });
    add.flush({ id: 't3', title: 'Take the car in for its service', notes: 'Saturday', done: false, createdAt: 3 });
    await flush();
    expect(all('voice-added').length).toBe(1);
    expect(all('voice-add').length).toBe(1); // the milk is still yours to decide
  });

  it('explains a blocked microphone, and sends nothing', async () => {
    mic.startError = new DOMException('Permission denied', 'NotAllowedError');
    el<HTMLButtonElement>('voice-start')!.click();
    await flush();
    expect(text('voice-error')).toBe('Microphone access is blocked. Allow it for this site in the address bar, then try again.');
    httpTesting().expectNone('/ai/voice-task');
  });

  it('says so when the recording cannot be read, and sends nothing', async () => {
    mic.stopError = new Error('Unable to decode audio data');
    await speak();
    expect(text('voice-error')).toBe('Could not read the recording. Try again.');
    httpTesting().expectNone('/ai/voice-task');
  });

  it('does not send a recording that is too short', async () => {
    mic.recording = new Blob([new Uint8Array(200)], { type: 'audio/webm' });
    await speak();
    expect(text('voice-error')).toBe('That was too short. Press the button, say the task, then press Stop.');
    httpTesting().expectNone('/ai/voice-task');
  });

  it('says so when the voice note has no task in it', async () => {
    await speak();
    voiceRequest().flush({ result: { heard: 'What a lovely day it is today.', tasks: [] } });
    await flush();
    expect(text('voice-none')).toContain('No task in that.');
  });

  it("shows the server's own words for a 429", async () => {
    await speak();
    voiceRequest().flush({ error: { status: 'RESOURCE_EXHAUSTED', message: 'quota' } }, { status: 429, statusText: 'Too Many Requests' });
    await flush();
    expect(text('voice-error')).toBe("Today's AI limit is used up. Try again tomorrow.");
  });

  it('says so when the server stopped waiting for the model (504)', async () => {
    await speak();
    voiceRequest().flush({ error: { status: 'DEADLINE_EXCEEDED', message: 'TaskFlow AI took too long to answer.' } }, { status: 504, statusText: 'Gateway Timeout' });
    await flush();
    expect(text('voice-error')).toBe('TaskFlow AI took too long to answer. Try again.');
    expect(el('voice-start')).not.toBeNull(); // you can try again right away
  });

  it('stops by itself at 30 seconds', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      el<HTMLButtonElement>('voice-start')!.click();
      await flush();
      vi.advanceTimersByTime(12_000);
      fixture.detectChanges();
      expect(text('voice-stop')).toBe('■ Stop · 12 s of 30');
      vi.advanceTimersByTime(18_000);
      await flush();
      voiceRequest().flush(REPLY); // sent without a click
      await flush();
      expect(all('voice-task').length).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('lets go of the microphone when you leave mid-recording', async () => {
    el<HTMLButtonElement>('voice-start')!.click();
    await flush();
    fixture.destroy();
    expect(mic.cancelled).toBe(1);
  });
});
