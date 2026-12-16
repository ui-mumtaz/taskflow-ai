// Lesson 3.2: the real answer from evidence 89, where the model ignored what listOpenTasks returned.
import assert from 'node:assert/strict';
import { dropKnown } from './plan-check';

const open = ['Write the boundary demo', 'call bank about lost card', 'Go to the gym', 'Go to the gym (Monday)',
  'Go to the gym (Thursday)', 'Finish the angular slides', 'Pay rent', 'Book a dentist appointment'];
const modelSaid = {
  tasks: [
    { title: 'Finish the Angular slides', notes: '', day: 'Wednesday' },
    { title: 'Book a dentist appointment', notes: '10:00 AM', day: 'Thursday' },
    { title: 'Call the bank about my lost card', notes: '', day: 'Anytime' },
  ],
  alreadyHave: [],
};
const checked = dropKnown(modelSaid, open);
console.log(JSON.stringify(checked, null, 1));
assert.deepEqual(checked.tasks.map((t) => t.title), ['Call the bank about my lost card']); // a near copy: still the model's job
assert.deepEqual(checked.alreadyHave, ['Finish the angular slides', 'Book a dentist appointment']);
assert.deepEqual(dropKnown({ tasks: [], alreadyHave: ['Pay rent'] }, open), { tasks: [], alreadyHave: ['Pay rent'] });
console.log('dropKnown: 3 checks passed');
