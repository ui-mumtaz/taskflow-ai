import { InjectionToken } from '@angular/core';
import { toWav } from './wav';

/**
 * Lesson 5.1: the microphone, behind a small interface.
 * The component never touches MediaRecorder itself: tests give it a fake, and a phone app could give it another.
 */
export interface VoiceRecorder {
  /** Asks for the microphone, then records. Fails with a DOMException: NotAllowedError, NotFoundError, NotSupportedError. */
  start(): Promise<void>;
  /** Stops, lets go of the microphone, and gives back the recording as 16 kHz WAV (see wav.ts for why). */
  stop(): Promise<Blob>;
  /** Stops and throws the recording away (the user left the page). */
  cancel(): void;
}

/** A factory, not one shared recorder: every voice box gets its own. */
export const VOICE_RECORDER = new InjectionToken<() => VoiceRecorder>('VOICE_RECORDER', {
  factory: () => () => new BrowserRecorder(),
});

/** What the browser records in: Chrome and Firefox WebM or Ogg with Opus, Safari MP4. We convert it to WAV anyway. */
const TYPES = ['audio/webm;codecs=opus', 'audio/ogg;codecs=opus', 'audio/webm', 'audio/mp4'];

/** Opus speech at 32 kbit/s: small in memory while recording. Voice needs no more. */
const BITS_PER_SECOND = 32_000;

class BrowserRecorder implements VoiceRecorder {
  private stream?: MediaStream;
  private recorder?: MediaRecorder;
  private chunks: Blob[] = [];

  async start(): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      throw new DOMException('This browser cannot record audio.', 'NotSupportedError');
    }
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true }); // the browser asks the user here
    const mimeType = TYPES.find((t) => MediaRecorder.isTypeSupported(t));
    this.recorder = new MediaRecorder(this.stream, { mimeType, audioBitsPerSecond: BITS_PER_SECOND });
    this.chunks = [];
    this.recorder.ondataavailable = (e) => this.chunks.push(e.data);
    this.recorder.start();
  }

  stop(): Promise<Blob> {
    const recorder = this.recorder;
    if (!recorder || recorder.state === 'inactive') return Promise.resolve(new Blob());
    return new Promise<Blob>((resolve) => {
      // the last chunk arrives just before "stop": only then is the recording complete
      recorder.onstop = () => {
        this.release();
        resolve(toWav(new Blob(this.chunks, { type: recorder.mimeType })));
      };
      recorder.stop();
    });
  }

  cancel(): void {
    if (this.recorder?.state === 'recording') {
      this.recorder.onstop = null;
      this.recorder.stop();
    }
    this.release();
  }

  /** Stop every track: until then the browser keeps the microphone on (and shows the red dot). */
  private release(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = undefined;
  }
}
