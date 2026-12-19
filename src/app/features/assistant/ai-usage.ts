import { httpResource } from '@angular/common/http';
import { Component, input } from '@angular/core';
import { AI } from '../../core/auth/token-store';

/** Lesson 6.1: what GET /ai/usage answers. The server counts; the page only shows. */
export interface AiUsageToday {
  model: string;
  calls: number;
  tokens: number;
  cost: number;
  unpriced: number;
  allowance: number;
  left: number;
  cachedAnswers: number;
}

/** "Today: 3,214 of 50,000 tokens · about $0.0041 · 2 answers from the cache". Costs nothing: no model call. */
@Component({
  selector: 'app-ai-usage',
  template: `
    @if (usage.hasValue()) {
      @let u = usage.value();
      <p class="text-xs text-slate-500 dark:text-slate-400" data-testid="ai-usage">
        Today: {{ n(u.tokens) }} of {{ n(u.allowance) }} tokens
        · {{ u.unpriced && !u.cost ? 'no price for ' + u.model : 'about $' + u.cost.toFixed(4) }}
        · {{ u.cachedAnswers }} {{ u.cachedAnswers === 1 ? 'answer' : 'answers' }} from the cache
      </p>
    }
  `,
})
export class AiUsage {
  /** 3214 → "3,214". toLocaleString, not DecimalPipe: the pipe put 6.43 kB of number formatting into main (measured: 323.44 → 317.01 kB). */
  protected n(value: number): string {
    return value.toLocaleString('en-US');
  }

  /** Any change asks again: the page bumps it after every answer. */
  readonly refresh = input(0);

  protected readonly usage = httpResource<AiUsageToday>(() => {
    this.refresh();
    return `${AI}/usage`;
  });
}
