/**
 * Lesson 2.1: one place that turns an AI failure into words a user can read.
 * streamFlow errors are plain Errors: "Server returned: 503: {json body}" before the stream, "STATUS: message" during it.
 * A resource wraps them: value() throws a ResourceValueError whose cause is the original error.
 */
export function aiStatus(error: unknown): number | undefined {
  const http = /^Server returned: (\d+):/.exec(rootError(error).message);
  return http ? Number(http[1]) : undefined;
}

export function aiErrorText(error: unknown): string {
  const e = rootError(error);
  const status = aiStatus(e);
  if (e instanceof TypeError || status === 502) return 'Cannot reach TaskFlow AI. Is "npm run ai" running?';
  if (status === 429) return "Today's AI limit is used up. Try again tomorrow.";
  if (status === 503) return 'The AI model is busy right now. Try again in a minute.';
  if (status === 400) {
    // our own input check (Lesson 1.2): its message is written for people
    try { return JSON.parse(e.message.replace(/^Server returned: 400: /, '')).error.message; } catch { /* not our JSON error body */ }
  }
  // anything else may carry internal details (URLs, stack lines): never show those to a user
  if (status !== undefined) return 'TaskFlow AI could not answer. Try again.';
  return e.message.split('\n')[0] || 'TaskFlow AI could not answer.';
}

/** Unwrap Angular's ResourceValueError ("Resource is currently in an error state") to the real error. */
function rootError(error: unknown): Error {
  let e = error instanceof Error ? error : new Error(String(error));
  while (e.cause instanceof Error) e = e.cause;
  return e;
}
