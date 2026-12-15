import { aiErrorText, aiStatus } from './ai-error';

/** streamFlow's error for a non-200 reply, wrapped the way a resource wraps it. */
const failed = (status: number, body: object | string) => {
  const cause = new Error(`Server returned: ${status}: ${typeof body === 'string' ? body : JSON.stringify(body)}`);
  return new Error('Resource is currently in an error state (see Error.cause for details)', { cause });
};

describe('aiErrorText (Lesson 2.1)', () => {
  it('reads the status through the resource wrapper', () => {
    expect(aiStatus(failed(429, {}))).toBe(429);
    expect(aiStatus(new Error('UNAVAILABLE: busy'))).toBeUndefined(); // an error event inside the stream
  });

  it('turns each status into words for people', () => {
    expect(aiErrorText(failed(502, ''))).toBe('Cannot reach TaskFlow AI. Is "npm run ai" running?');
    expect(aiErrorText(new TypeError('Failed to fetch'))).toBe('Cannot reach TaskFlow AI. Is "npm run ai" running?');
    expect(aiErrorText(failed(429, { error: { message: 'retry in 16h22m45s' } }))).toBe("Today's AI limit is used up. Try again tomorrow.");
    expect(aiErrorText(failed(503, { error: { message: 'high demand' } }))).toBe('The AI model is busy right now. Try again in a minute.');
  });

  it('shows our own 400 message, but never the details of a 500', () => {
    expect(aiErrorText(failed(400, { error: { status: 'INVALID_ARGUMENT', message: 'question: String must contain at least 1 character(s)' } })))
      .toBe('question: String must contain at least 1 character(s)');
    expect(aiErrorText(failed(500, { error: { message: 'Failed to fetch from https://generativelanguage.googleapis.com/…' } })))
      .toBe('TaskFlow AI could not answer. Try again.');
  });
});
