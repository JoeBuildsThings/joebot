import test from 'node:test';
import assert from 'node:assert/strict';
import {addEvent, closeChecklist, compactItem} from '../cli/transcript.js';
import {detailOfEvent} from '../cli/describe.js';

const read = path => ({tool: 'read_file', arguments: {path}});

test('a step that ends replaces its own start, not another call of the same tool', () => {
  let steps = [];
  steps = addEvent(steps, {phase: 'requested', ...read('a.js')});
  steps = addEvent(steps, {phase: 'requested', ...read('b.js')});
  steps = addEvent(steps, {phase: 'completed', ...read('a.js'), result: {content: '1: x'}});
  assert.deepEqual(steps.map(step => [step.phase, step.arguments.path]), [['completed', 'a.js'], ['requested', 'b.js']]);
  steps = addEvent(steps, {phase: 'note', text: 'busy'});
  steps = addEvent(steps, {phase: 'denied', ...read('b.js')});
  assert.deepEqual(steps.map(step => step.phase), ['completed', 'denied', 'note']);
});

test('adding a step leaves the earlier list alone, so a screen can compare them', () => {
  const before = [{phase: 'requested', ...read('a.js')}];
  addEvent(before, {phase: 'completed', ...read('a.js'), result: {}});
  assert.equal(before[0].phase, 'requested');
});

test('the reply ends the last task of a checklist, and no other', () => {
  const list = (...statuses) => {
    const tasks = statuses.map((status, i) => ({task: `Step ${i}`, status}));
    const done = statuses.filter(status => status === 'done').length;
    return [{phase: 'completed', tool: 'update_tasks', arguments: {tasks}, result: {done, left: tasks.length - done}}, {phase: 'completed', ...read('a.js'), result: {}}];
  };
  const shown = steps => detailOfEvent(closeChecklist(steps)[0]);
  assert.equal(shown(list('done', 'done', 'doing')), '3 of 3 done');
  assert.equal(shown(list('doing')), '1 of 1 done');
  assert.equal(shown(list('done', 'doing', 'waiting')), '1 of 3 done');
  assert.equal(shown(list('done', 'doing', 'done')), '2 of 3 done', 'one in the middle was left out, not finished');
  assert.equal(shown(list('done', 'waiting')), '1 of 2 done');
  assert.equal(shown(list('done', 'done')), '2 of 2 done');
  assert.equal(detailOfEvent(closeChecklist(list('done', 'doing'), {stopped: true})[0]), '1 of 2 done');
  const none = [{phase: 'completed', ...read('a.js'), result: {}}];
  assert.equal(closeChecklist(none), none);
});

test('a saved item keeps the outcome of a step and drops its long parts', () => {
  const item = compactItem({
    id: '1',
    input: 'write it',
    reply: 'Done.',
    busy: true,
    events: [
      {phase: 'completed', tool: 'write_file', arguments: {path: 'a.js', content: 'x'.repeat(5000)}, result: {linesAdded: 1, linesRemoved: 0, bytesWritten: 5000}},
      {phase: 'note', text: 'Trying again.', extra: 1}
    ]
  });
  assert.deepEqual(Object.keys(item), ['id', 'input', 'reply', 'events']);
  assert.equal(item.events[0].detail, '1 added');
  assert.ok(JSON.stringify(item).length < 600);
  assert.deepEqual(item.events[1], {phase: 'note', text: 'Trying again.'});
});
