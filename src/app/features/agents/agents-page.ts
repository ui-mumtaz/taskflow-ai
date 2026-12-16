import { Component, inject, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/auth/token-store';

/** AI 4.1: a read-only key for AI agents (the TaskFlow MCP server). The server keeps only its hash. */
@Component({
  selector: 'app-agents-page',
  template: `
    <section class="max-w-2xl space-y-4">
      <h1 class="text-2xl font-bold">Agent access</h1>
      <p class="text-sm text-slate-500 dark:text-slate-400">
        AI agents (Claude, Gemini CLI, VS Code) read your tasks through the TaskFlow MCP server.
        Give it a read-only key, never your password. A read-only key can list and read tasks, nothing else.
      </p>

      <div class="flex gap-2">
        <button type="button" class="rounded bg-indigo-600 px-4 py-2 font-medium text-white disabled:opacity-50"
                [disabled]="busy()" (click)="create()" data-testid="agent-create">Create a read-only key</button>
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
    </section>
  `,
})
export default class AgentsPage {
  private readonly http = inject(HttpClient);
  protected readonly key = signal<string | null>(null);
  protected readonly status = signal('');
  protected readonly busy = signal(false);

  protected async create(): Promise<void> {
    await this.run(async () => {
      const { agentToken } = await firstValueFrom(
        this.http.post<{ agentToken: string }>(`${API}/auth/agent-tokens`, { scope: 'read' }),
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
