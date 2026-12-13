import { SchemaPath, maxLength, required, validate } from '@angular/forms/signals';

/** The same title rules for the add form and the edit form. */
export function titleRules(title: SchemaPath<string>, isTaken: (title: string) => boolean): void {
  required(title, { message: 'Give the task a title.' });
  validate(title, ({ value }) =>
    value().length > 0 && value().trim().length === 0
      ? { kind: 'blank', message: 'Spaces alone are not a title.' }
      : undefined,
  );
  maxLength(title, 80, { message: 'Keep it under 80 characters.' });
  validate(title, ({ value }) =>
    isTaken(value()) ? { kind: 'duplicate', message: 'You already have this task.' } : undefined,
  );
}
