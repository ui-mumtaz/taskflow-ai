// Lesson 3.2: plain code, no Genkit, no key: easy to test (npx tsx ai/plan-check.test.ts).
export interface Plan {
  tasks: { title: string; notes: string; day: string }[];
  alreadyHave: string[];
}

/**
 * Lesson 3.2: the model does not always do what the prompt says. In one real run it read the open tasks,
 * then planned three of them as new. Code makes exact copies impossible: a planned title that matches
 * an open task (any case) moves to alreadyHave. Near copies ("Call the bank" vs "call bank about lost card") stay the model's job.
 */
export function dropKnown<P extends Plan>(plan: P, open: string[]): P {
  const known = new Map(open.map((t) => [t.trim().toLowerCase(), t]));
  const isKnown = (title: string) => known.has(title.trim().toLowerCase());
  const moved = plan.tasks.filter((t) => isKnown(t.title)).map((t) => known.get(t.title.trim().toLowerCase())!);
  return {
    ...plan,
    tasks: plan.tasks.filter((t) => !isKnown(t.title)),
    alreadyHave: [...new Set([...plan.alreadyHave, ...moved])],
  };
}

