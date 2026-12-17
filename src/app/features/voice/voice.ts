import * as z from 'zod/mini';
import { PlannedTaskSchema } from '../plan/plan';

/**
 * Lesson 5.1: what the server sends back for a voice note. `heard` is shown to the user:
 * if Gemini misheard "bank" as "tank", you see it before anything is added.
 */
export const VoiceReplySchema = z.object({
  heard: z.string().check(z.maxLength(600)),
  tasks: z.array(PlannedTaskSchema).check(z.maxLength(5)),
});

export type VoiceReply = z.infer<typeof VoiceReplySchema>;

export const parseVoiceReply = (raw: unknown): VoiceReply => z.object({ result: VoiceReplySchema }).parse(raw).result;

/** The app stops recording here. Audio costs 25 input tokens a second on Gemini 3: 30 s = 750 tokens. */
export const MAX_SECONDS = 30;

/** A microphone failure in words. getUserMedia fails with a DOMException, and its name says why. */
export function micErrorText(error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  switch (name) {
    case 'NotAllowedError': return 'Microphone access is blocked. Allow it for this site in the address bar, then try again.';
    case 'NotFoundError': return 'No microphone found. Plug one in, or type the task instead.';
    case 'NotSupportedError': return 'This browser cannot record audio. Type the task instead.';
    default: return 'The microphone did not start. Try again.';
  }
}
