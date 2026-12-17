import * as z from 'zod/mini'; // namespace import + zod/mini: this page is 22 kB. With { z } from 'zod' it was 433 kB

/**
 * Lesson 3.1: the plan the AI sends back, written once as a Zod schema.
 * The server's Genkit schema forces Gemini into this shape. This copy checks the answer again in the browser:
 * the server is code we can change, and a wrong shape should become a clear error, not a broken page.
 */
export const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday', 'Anytime'] as const;

/** One planned task. Lesson 5.1: a voice note gives back the same shape, so it's shared. */
export const PlannedTaskSchema = z.object({
  title: z.string().check(z.minLength(3), z.maxLength(80)),
  notes: z.string().check(z.maxLength(200)),
  day: z.enum(DAYS),
});

export const PlanSchema = z.object({
  tasks: z.array(PlannedTaskSchema).check(z.maxLength(8)), // Lesson 3.2: can be empty: everything may already be on your list
  /** Lesson 3.2: what the sentence asks for that you already have (titles from the listOpenTasks tool). */
  alreadyHave: z.array(z.string()).check(z.maxLength(8)),
});

/** The type comes from the schema: one source of truth, no hand-written interface to forget. */
export type Plan = z.infer<typeof PlanSchema>;
export type PlannedTask = Plan['tasks'][number];

/** Genkit's reply envelope: { result: … }. parse() throws a ZodError if anything is off. */
export const parsePlanReply = (raw: unknown): Plan => z.object({ result: PlanSchema }).parse(raw).result;

/**
 * The day goes into the notes: a TaskFlow task has no date field (yet).
 * Lesson 5.2: Gemini sometimes puts the day in BOTH fields (day "Thursday", notes "Thursday" or "Thu"),
 * and we saved "Thursday · Thursday". Notes that only repeat the day are dropped, in code, every time.
 */
export const notesFor = (t: PlannedTask): string => {
  const day = t.day === 'Anytime' ? '' : t.day;
  const notes = t.notes.trim();
  const word = notes.replace(/\.$/, '').toLowerCase(); // "Thu." → "thu"
  const repeatsDay = day !== '' && word.length >= 3 && day.toLowerCase().startsWith(word);
  return [day, repeatsDay ? '' : notes].filter(Boolean).join(' · ');
};

/**
 * The task server refuses two tasks with the same title (409). A plan can repeat one on purpose:
 * "gym on monday and thursday" came back as two "Go to the gym" tasks. Add the day to tell them apart.
 */
export const titleFor = (t: PlannedTask, plan: Plan): string =>
  plan.tasks.filter((o) => o.title.toLowerCase() === t.title.toLowerCase()).length > 1 && t.day !== 'Anytime'
    ? `${t.title} (${t.day})`
    : t.title;
