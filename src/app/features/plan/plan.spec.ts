import { PlannedTask, notesFor } from './plan';

const task = (day: PlannedTask['day'], notes: string): PlannedTask => ({ title: 'Call the plumber', day, notes });

describe('notesFor (Lesson 5.2: the day once, never twice)', () => {
  it('puts the day first, then the notes', () => {
    expect(notesFor(task('Thursday', 'about the leak'))).toBe('Thursday · about the leak');
    expect(notesFor(task('Anytime', 'about the leak'))).toBe('about the leak');
    expect(notesFor(task('Anytime', ''))).toBe('');
  });

  it('drops notes that only repeat the day (a real answer for the whiteboard photo)', () => {
    expect(notesFor(task('Thursday', 'Thursday'))).toBe('Thursday');
    expect(notesFor(task('Thursday', 'Thu'))).toBe('Thursday');
    expect(notesFor(task('Thursday', ' thu. '))).toBe('Thursday');
  });

  it('keeps notes that only start like a day', () => {
    expect(notesFor(task('Thursday', 'Th'))).toBe('Thursday · Th'); // too short to be sure
    expect(notesFor(task('Monday', 'Thu'))).toBe('Monday · Thu');   // a different day: keep it, the user decides
  });
});
