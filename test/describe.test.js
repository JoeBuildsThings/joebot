import test from 'node:test';
import assert from 'node:assert/strict';
import {detailOfEvent, stateOf, targetOf, toolParts} from '../cli/describe.js';
import {addEvent, compactItem} from '../cli/transcript.js';

const done = (tool, args, result) => ({phase: 'completed', tool, arguments: args, result});

test('every tool has words of its own, so none shows as raw JSON', async () => {
  process.env.OPENROUTER_API_KEY ||= 'test';
  const {tools} = await import('../server/tools/index.js');
  for (const name of Object.keys(tools)) {
    assert.notEqual(toolParts(name, {})[0], name, name);
  }
});

test('outcomes of the newer tools read as plain words', () => {
  assert.equal(detailOfEvent(done('read_page', {url: 'https://a.example/x'}, {title: 'The guide', part: '1 of 3', text: 'x'})), 'The guide, part 1 of 3');
  assert.equal(detailOfEvent(done('read_page', {url: 'https://a.example/x'}, {part: '1 of 1', text: 'x'})), 'Read');
  assert.equal(detailOfEvent(done('read_page', {url: 'https://a.example/x'}, {moved_to: 'https://b.example/y'})), 'Moved to b.example');
  assert.equal(detailOfEvent(done('run_command', {command: 'npm start'}, {id: 1, running: true, stdout: 'x', stderr: ''})), 'Running in the background');
  assert.equal(detailOfEvent(done('check_command', {id: 1}, {id: 1, command: 'npm start', running: true, stdout: '', stderr: ''})), 'Still running');
  assert.match(detailOfEvent(done('check_command', {id: 1}, {id: 1, command: 'npm test', running: false, exitCode: 1, stdout: '', stderr: 'Error: no'})), /^exit 1/);
  assert.equal(detailOfEvent(done('ask_user', {question: 'Which?'}, {answer: 'This one'})), 'This one');
  assert.equal(detailOfEvent(done('ask_user', {question: 'Which?'}, {answer: null})), 'Closed without an answer');
  assert.equal(detailOfEvent(done('explore', {task: 'x'}, {report: 'long', lookups: 1})), 'Reported back after 1 lookup');
  assert.equal(targetOf(done('check_command', {id: 1}, {command: 'npm start'})), 'npm start');
  assert.equal(targetOf({phase: 'requested', tool: 'check_command', arguments: {id: 1}}), 'command 1');
});

test('a step failed when it did, not when its words begin that way', () => {
  const page = done('read_page', {url: 'https://a.example/x'}, {title: 'Error handling in Express', part: '1 of 1', text: 'x'});
  const answer = done('ask_user', {question: 'Which?'}, {answer: 'Error messages first'});
  const stopped = done('check_command', {id: 1, stop: true}, {id: 1, command: 'npm run dev', running: false, exitCode: 143, signal: 'SIGTERM', success: false, stdout: '', stderr: ''});
  const failed = [
    done('run_command', {command: 'npm test'}, {exitCode: 1, success: false, stdout: '', stderr: ''}),
    done('read_file', {path: 'a'}, {error: 'There is no file a.'}),
    {phase: 'denied', tool: 'run_command', arguments: {command: 'x'}}
  ];
  assert.deepEqual([page, answer, stopped, done('run_command', {command: 'ls'}, {exitCode: 0, success: true, stdout: '', stderr: ''})].map(stateOf), ['done', 'done', 'done', 'done']);
  assert.equal(detailOfEvent(stopped), 'Stopped');
  assert.deepEqual(failed.map(stateOf), ['failed', 'failed', 'failed']);
  const saved = events => compactItem({id: '1', input: 'x', reply: 'y', events}).events;
  assert.deepEqual(saved([page, answer, ...failed]).map(stateOf), ['done', 'done', 'failed', 'failed', 'failed']);
  // Chats saved before a step kept its state have only the words.
  assert.deepEqual(['exit 1, no', 'exit 0, ok', 'Error: no', 'Denied', '3 lines'].map(detail => stateOf({phase: 'completed', tool: 'run_command', detail})), ['failed', 'done', 'failed', 'failed', 'done']);
});

test('a step that was running when the terminal was killed is not shown as running for ever', () => {
  const running = {phase: 'requested', tool: 'run_command', arguments: {command: 'npm test'}};
  assert.equal(stateOf(running), 'running');
  const [saved] = compactItem({id: '1', input: 'x', reply: 'y', events: [running]}).events;
  assert.deepEqual([detailOfEvent(saved), stateOf(saved)], ['Not finished', 'failed']);
});

test('a helper shows what it is looking at, in one row that ends with its report', () => {
  const ask = {tool: 'explore', arguments: {task: 'How does login work?'}};
  let steps = addEvent([], {phase: 'requested', ...ask});
  steps = addEvent(steps, {phase: 'progress', ...ask, detail: 'Read auth.js'});
  steps = addEvent(steps, {phase: 'progress', ...ask, detail: 'Read login.js'});
  assert.equal(steps.length, 1);
  assert.equal(detailOfEvent(steps[0]), 'Read login.js');
  steps = addEvent(steps, {phase: 'completed', ...ask, result: {report: 'x', lookups: 2}});
  assert.deepEqual(steps.map(detailOfEvent), ['Reported back after 2 lookups']);
});

test('only the newest checklist stays among the steps, and it is saved with the chat', () => {
  const list = status => ({tool: 'update_tasks', arguments: {tasks: [{task: 'Read', status}]}});
  let steps = addEvent([], {phase: 'requested', ...list('doing')});
  steps = addEvent(steps, {phase: 'completed', ...list('doing'), result: {done: 0, left: 1}});
  steps = addEvent(steps, {phase: 'requested', tool: 'read_file', arguments: {path: 'a'}});
  steps = addEvent(steps, {phase: 'requested', ...list('done')});
  steps = addEvent(steps, {phase: 'completed', ...list('done'), result: {done: 1, left: 0}});
  assert.deepEqual(steps.map(step => step.tool), ['read_file', 'update_tasks']);
  assert.equal(detailOfEvent(steps[1]), '1 of 1 done');
  assert.equal(compactItem({id: '1', input: 'x', reply: 'y', events: steps}).events[1].detail, '1 of 1 done');
});
