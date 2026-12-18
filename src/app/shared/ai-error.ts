/**
 * Lesson 2.1: one place that turns an AI failure into words a user can read.
 * streamFlow errors are plain Errors: "Server returned: 503: {json body}" before the stream, "STATUS: message" during it.
 * A resource wraps them: value() throws a ResourceValueError whose cause is the original error.
 *
 * Lesson 2.2: first sort the error into a kind (a union type), then every switch over that kind is checked by the compiler.
 * Lesson 3.1: httpResource fails with an HttpErrorResponse (not an Error at all), and its parse() with a ZodError.
 */
import { HttpErrorResponse } from '@angular/common/http';

export type AiFailure =
  | { kind: 'offline' } // the TaskFlow AI server is not running (502, or the network)
  | { kind: 'limit'; message?: string } // 429: Gemini's free tier, or (Lesson 6.1) our own daily allowance, in its own words
  | { kind: 'busy' } // 503: the model has too many requests right now
  | { kind: 'slow' } // 504 (Lesson 5.1): the model did not answer in time, so our server stopped waiting
  | { kind: 'invalid'; message: string } // 400: our own input check, written for people
  | { kind: 'bad-answer' } // the answer arrived, but not in the shape we asked for (a ZodError)
  | { kind: 'failed'; message?: string }; // anything else: never show internal details

export function aiStatus(error: unknown): number | undefined {
  const http = /^Server returned: (\d+):/.exec(rootError(error).message);
  return http ? Number(http[1]) : undefined;
}

export function aiFailure(error: unknown): AiFailure {
  if (error instanceof HttpErrorResponse) return httpFailure(error);
  const e = rootError(error);
  if (/^\$?ZodError$/.test(e.name)) return { kind: 'bad-answer' }; // zod/mini names it "$ZodError"
  const status = aiStatus(e);
  if (e instanceof TypeError || status === 502) return { kind: 'offline' };
  if (status === 429) return { kind: 'limit', message: allowanceMessage(ourError(e.message)) };
  if (/^RESOURCE_EXHAUSTED/.test(e.message)) return { kind: 'limit' };
  if (status === 503 || /^UNAVAILABLE/.test(e.message)) return { kind: 'busy' };
  if (status === 400 || status === 401) { // Lesson 6.1: 401 too ("Log in again to ask TaskFlow AI.")
    const message = ourError(e.message)?.message;
    if (typeof message === 'string') return { kind: 'invalid', message };
  }
  // an error event inside the stream ("UNAVAILABLE: …") has no HTTP status: its first line is safe to show
  if (status === undefined) return { kind: 'failed', message: e.message.split('\n')[0] || undefined };
  return { kind: 'failed' };
}

export function aiErrorText(error: unknown): string {
  const failure = aiFailure(error);
  switch (failure.kind) {
    case 'offline': return 'Cannot reach TaskFlow AI. Is "npm run ai" running?';
    case 'limit': return failure.message ?? "Today's AI limit is used up. Try again tomorrow.";
    case 'busy': return 'The AI model is busy right now. Try again in a minute.';
    case 'slow': return 'TaskFlow AI took too long to answer. Try again.';
    case 'invalid': return failure.message;
    case 'bad-answer': return 'TaskFlow AI sent an answer in the wrong shape. Try again.';
    case 'failed': return failure.message ?? 'TaskFlow AI could not answer. Try again.';
    default: return failure satisfies never; // a new kind without a message here = a compile error
  }
}

/** Lesson 3.1: the same kinds from an HttpClient error. Status 0 = the request never got an answer. */
function httpFailure(e: HttpErrorResponse): AiFailure {
  if (e.status === 0 || e.status === 502) return { kind: 'offline' };
  if (e.status === 429) return { kind: 'limit', message: allowanceMessage(e.error?.error) };
  if (e.status === 503) return { kind: 'busy' };
  if (e.status === 504) return { kind: 'slow' };
  const message = e.error?.error?.message; // our server's JSON error body
  // Lesson 5.2: a 413 ("That photo is too big…") is our own words too
  if ((e.status === 400 || e.status === 401 || e.status === 413) && typeof message === 'string') return { kind: 'invalid', message };
  return { kind: 'failed' };
}

/** Unwrap Angular's ResourceValueError ("Resource is currently in an error state") to the real error. */
function rootError(error: unknown): Error {
  let e = error instanceof Error ? error : new Error(String(error));
  while (e.cause instanceof Error) e = e.cause;
  return e;
}

/** Our server's JSON error body after "Server returned: 401: ": { error: { message } }. */
function ourError(text: string): { message?: unknown; reason?: unknown } | undefined {
  try {
    return JSON.parse(text.replace(/^Server returned: \d+: /, '')).error;
  } catch {
    return undefined;
  }
}

/** Lesson 6.1: only OUR allowance refusal is shown word for word. Gemini's own 429 is a long technical text: never shown. */
function allowanceMessage(error: { message?: unknown; reason?: unknown } | undefined): string | undefined {
  return error?.reason === 'daily-allowance' && typeof error.message === 'string' ? error.message : undefined;
}
