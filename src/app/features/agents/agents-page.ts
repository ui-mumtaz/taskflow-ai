import { Component, computed, inject, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse, httpResource } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/auth/token-store';
import { Task } from '../tasks/task.model';
import { TaskStore } from '../tasks/task-store';

type Scope = 'read' | 'propose';

/** AI 4.2: a change an agent suggested. Nothing happens until you approve it. */
export interface Proposal {
  id: string;
  action: 'add' | 'done';
  title: string;
  notes?: string;
  taskId?: string;
  status: 'pending' | 'approved' | 'rejected';
}

/**
 * AI 4.1: keys for AI agents (the TaskFlow MCP server). The server keeps only their hash.
 * AI 4.2: a "propose" key lets an agent SUGGEST changes. You approve or reject each one here.
 */
@Component({
  selector: 'app-agents-page',
  template: `
    <section class="max-w-2xl space-y-4">
      <h1 class="text-2xl font-bold">Agent access</h1>
      <p class="text-sm text-slate-500 dark:text-slate-400">
        AI agents (Claude, Gemini CLI, VS Code) use your tasks through the TaskFlow MCP server.
        Give it a key, never your password. A read-only key can list and read tasks, nothing else.
        A propose key can also suggest new tasks and finished ones: nothing changes until you approve it below.
      </p>

      <div class="flex flex-wrap gap-2">
        <button type="button" class="rounded bg-indigo-600 px-4 py-2 font-medium text-white disabled:opacity-50"
                [disabled]="busy()" (click)="create('read')" data-testid="agent-create">Create a read-only key</button>
        <button type="button" class="rounded border border-indigo-600 px-4 py-2 font-medium text-indigo-600 disabled:opacity-50"
                [disabled]="busy()" (click)="create('propose')" data-testid="agent-create-propose">Create a propose key</button>
        <button type="button" class="rounded border border-red-600 px-4 py-2 font-medium text-red-600 disabled:opacity-50"
                [disabled]="busy()" (click)="revokeAll()" data-testid="agent-revoke">Revoke all keys</button>
      </div>

      @if (key(); as k) {
        <div class="space-y-2 rounded border border-amber-500 bg-amber-50 p-3 dark:bg-amber-950" data-testid="agent-key">
          <p class="font-semibold">Copy it now: you will not see this key again.</p>
          <code class="block break-all rounded bg-white px-2 py-1 font-mono text-sm dark:bg-slate-900">{{ k }}</code>
          <p class="text-sm">Put it in the MCP server's environment as <code>TASKFLOW_AGENT_TOKEN</code>.</p>
        </div>
      }
      @if (status(); as s) {
        <p class="text-sm" role="status" data-testid="agent-status">{{ s }}</p>
      }

      <div class="space-y-2 border-t border-slate-200 pt-4 dark:border-slate-700">
        <div class="flex items-center justify-between">
          <h2 class="text-lg font-semibold">Waiting for your approval</h2>
          <button type="button" class="text-sm text-indigo-600 underline" (click)="proposals.reload()" data-testid="proposals-refresh">Check again</button>
        </div>
        @if (proposals.error()) {
          <p class="text-sm text-red-600" data-testid="proposals-error">Could not load the agents' proposals.</p>
        } @else {
          @for (p of pending(); track p.id) {
            <div class="flex items-center gap-3 rounded border border-slate-200 p-3 dark:border-slate-700" [attr.data-testid]="'proposal-' + p.id">
              <div class="flex-1">
                <p class="font-medium">{{ p.action === 'add' ? 'Add task' : 'Mark done' }}: {{ p.title }}</p>
                @if (p.notes) { <p class="text-sm text-slate-500">{{ p.notes }}</p> }
                <p class="text-xs text-slate-400">{{ p.id }} · suggested by an agent</p>
              </div>
              <button type="button" class="rounded bg-emerald-600 px-3 py-1 text-sm font-medium text-white disabled:opacity-50"
                      [disabled]="busy()" (click)="decide(p, 'approve')" [attr.data-testid]="'approve-' + p.id">Approve</button>
              <button type="button" class="rounded border border-slate-400 px-3 py-1 text-sm disabled:opacity-50"
                      [disabled]="busy()" (click)="decide(p, 'reject')" [attr.data-testid]="'reject-' + p.id">Reject</button>
            </div>
          } @empty {
            <p class="text-sm text-slate-500" data-testid="proposals-empty">Nothing is waiting. When an agent proposes a change, it shows up here.</p>
          }
        }
      </div>
    </section>
  `,
})
export default class AgentsPage {
  private readonly http = inject(HttpClient);
  private readonly store = inject(TaskStore);
  protected readonly key = signal<string | null>(null);
  protected readonly status = signal('');
  protected readonly busy = signal(false);

  /** GET /api/proposals: only the pending ones. "Check again" reloads it. */
  protected readonly proposals = httpResource<Proposal[]>(() => `${API}/proposals`, { defaultValue: [] });
  protected readonly pending = computed(() => (this.proposals.hasValue() ? this.proposals.value() : []));

  protected async create(scope: Scope): Promise<void> {
    await this.run(async () => {
      const { agentToken } = await firstValueFrom(
        this.http.post<{ agentToken: string }>(`${API}/auth/agent-tokens`, { scope }),
      );
      this.key.set(agentToken);
      this.status.set('');
    });
  }

  protected async revokeAll(): Promise<void> {
    await this.run(async () => {
      const { revoked } = await firstValueFrom(this.http.delete<{ revoked: number }>(`${API}/auth/agent-tokens`));
      this.key.set(null);
      this.status.set(revoked === 1 ? 'Revoked 1 key. Agents using it lose access now.' : `Revoked ${revoked} keys. Agents using them lose access now.`);
    });
  }

  /** You decide. Only "approve" changes a task; the server does it, and we put the result in the task list. */
  protected async decide(p: Proposal, verb: 'approve' | 'reject'): Promise<void> {
    await this.run(async () => {
      const { task } = await firstValueFrom(
        this.http.post<{ proposal: Proposal; task: Task | null }>(`${API}/proposals/${p.id}/${verb}`, {}),
      );
      if (task) this.store.upsert(task);
      this.status.set(
        verb === 'reject' ? `Rejected: nothing changed.`
          : p.action === 'add' ? `Approved: added “${p.title}”.` : `Approved: “${p.title}” is done.`,
      );
    });
    this.proposals.reload(); // approved, rejected, or someone else decided first (409): show what is still waiting
  }

  private async run(work: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    try {
      await work();
    } catch (e) {
      this.status.set(e instanceof HttpErrorResponse && e.error?.message ? e.error.message : 'Could not reach the task server.');
    } finally {
      this.busy.set(false);
    }
  }
}
