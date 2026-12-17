import { Component, inject } from '@angular/core';
import { AgentInbox } from './agent-inbox';
import { declareTaskTools } from './task-tools';

/**
 * Lesson 5.3: while this box is on the Tasks page, AI agents in this tab see TaskFlow's tools.
 * What they ask for shows up here, and nothing changes until you click Approve.
 */
@Component({
  selector: 'app-agent-requests',
  template: `
    @for (r of inbox.requests(); track r.id) {
      <div class="mt-3 rounded-md border border-violet-300 bg-violet-50 px-4 py-3 text-sm dark:border-violet-800 dark:bg-violet-950" role="group" aria-label="A request from an AI agent" data-testid="agent-request">
        <p class="font-medium text-violet-900 dark:text-violet-200">🤖 An AI agent in this tab asks you to:</p>
        <p class="mt-1" data-testid="agent-request-text">
          @if (r.kind === 'add') {
            Add the task <b>{{ r.title }}</b>@if (r.notes) { · {{ r.notes }} }
          } @else {
            Mark <b>{{ r.title }}</b> as done
          }
        </p>
        <div class="mt-2 flex gap-2">
          <button type="button" class="rounded-md bg-violet-600 px-3 py-1 font-medium text-white" (click)="inbox.answer(r.id, 'approved')" data-testid="agent-approve">Approve</button>
          <button type="button" class="rounded-md border border-violet-300 px-3 py-1 dark:border-violet-700" (click)="inbox.answer(r.id, 'rejected')" data-testid="agent-reject">No</button>
        </div>
      </div>
    }
  `,
})
export class AgentRequests {
  protected readonly inbox = inject(AgentInbox);

  constructor() {
    declareTaskTools(); // registered now, unregistered when this component is destroyed
  }
}
