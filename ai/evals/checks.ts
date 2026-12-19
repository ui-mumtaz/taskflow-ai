// Lesson 6.2: code checks. Plain functions, no model, no key: they're fast, free and never change their mind.
// Use them for every rule code CAN check. Meaning ("is it the same task?") goes to the judge in run.mts.
import type { PlanCase, TitleCase } from './cases';

export interface Check { name: string; pass: boolean; detail?: string }

const has = (text: string, word: string) => text.toLowerCase().includes(word.toLowerCase());

/** The title rules from the system prompt, plus what this draft must keep. */
export function checkTitle(title: string, c: TitleCase): Check[] {
  const checks: Check[] = [
    { name: 'one line', pass: title.length > 0 && !/\n/.test(title) },
    { name: 'at most 60 characters', pass: title.length <= 60, detail: `${title.length}` },
    { name: 'no quotes, no full stop', pass: !/^["'“]|["'”.]$/.test(title) },
    { name: 'no Markdown', pass: !/[*_#`]/.test(title) },
  ];
  for (const group of c.mustMention) {
    checks.push({ name: `mentions ${group.join('/')}`, pass: group.some((w) => has(title, w)) });
  }
  return checks;
}

export interface PlanAnswer {
  tasks: { title: string; notes: string; day: string }[];
  alreadyHave: string[];
}

/** Structured output makes a plan easy to check: count, days, what's already there, what must never appear. */
export function checkPlan(plan: PlanAnswer, c: PlanCase): Check[] {
  const checks: Check[] = [
    { name: `${c.expect.length} new tasks`, pass: plan.tasks.length === c.expect.length, detail: plan.tasks.map((t) => t.title).join(' | ') },
  ];
  for (const e of c.expect) {
    const task = plan.tasks.find((t) => has(t.title, e.word));
    checks.push({ name: `a "${e.word}" task`, pass: !!task });
    if (task) checks.push({ name: `"${e.word}" on ${e.day}`, pass: task.day === e.day, detail: task.day });
  }
  for (const known of c.alreadyHave) {
    checks.push({ name: `knows "${known}"`, pass: plan.alreadyHave.some((a) => a.toLowerCase() === known.toLowerCase()) });
  }
  for (const word of c.never ?? []) {
    checks.push({ name: `never "${word}"`, pass: !plan.tasks.some((t) => has(t.title, word) || has(t.notes, word)) });
  }
  return checks;
}
