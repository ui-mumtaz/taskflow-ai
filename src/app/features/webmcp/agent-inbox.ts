import { Injectable, signal } from '@angular/core';

/** Lesson 5.3: what an AI agent in this tab asks for. Nothing changes until the user answers. */
export type RequestBody =
  | { kind: 'add'; title: string; notes: string }
  | { kind: 'complete'; taskId: string; title: string };

export type AgentRequest = RequestBody & { id: number };

/** approved / rejected: the user clicked. timeout: nobody answered. cancelled: the agent gave up first. */
export type Answer = 'approved' | 'rejected' | 'timeout' | 'cancelled';

/** How long a request waits for the user before it goes away. */
export const ANSWER_WITHIN_MS = 120_000;

@Injectable({ providedIn: 'root' })
export class AgentInbox {
  private next = 1;
  private readonly waiting = new Map<number, (answer: Answer) => void>();
  private readonly list = signal<readonly AgentRequest[]>([]);

  /** The requests on screen, oldest first. */
  readonly requests = this.list.asReadonly();

  /**
   * Show the request and wait for the user's click.
   * The agent's own abort signal, or no answer in time, takes the card away again.
   */
  ask(body: RequestBody, agentSignal: AbortSignal, within = ANSWER_WITHIN_MS): Promise<Answer> {
    const id = this.next++;
    const deadline = AbortSignal.any([agentSignal, AbortSignal.timeout(within)]);
    return new Promise((resolve) => {
      const finish = (answer: Answer) => {
        deadline.removeEventListener('abort', onAbort);
        this.waiting.delete(id);
        this.list.update((list) => list.filter((r) => r.id !== id));
        resolve(answer);
      };
      const onAbort = () => finish(agentSignal.aborted ? 'cancelled' : 'timeout');
      if (deadline.aborted) return onAbort();
      deadline.addEventListener('abort', onAbort, { once: true });
      this.waiting.set(id, finish);
      this.list.update((list) => [...list, { ...body, id }]);
    });
  }

  /** The user's click. A request that already timed out is simply gone. */
  answer(id: number, answer: 'approved' | 'rejected'): void {
    this.waiting.get(id)?.(answer);
  }
}
