import test from 'node:test';
import assert from 'node:assert/strict';
import {wordmark} from '../cli/tui/glyphs.js';
import {fitModel, fitStatus, hintFor, toolRow} from '../cli/tui/components.jsx';
import {visible} from '../cli/describe.js';

test('the wordmark fits its terminal, from 40 columns up', () => {
  assert.equal(wordmark(99, 40, false).length, 5);
  assert.equal(wordmark(39, 40, false).length, 3);
  assert.equal(wordmark(99, 15, false).length, 3);
  assert.deepEqual(wordmark(20, 40, false), []);
  for (const width of [39, 45, 60, 99]) {
    for (const plain of [true, false]) {
      const lines = wordmark(width, 40, plain);
      assert.ok(lines.length);
      assert.ok(lines.every(line => line.length <= width && line.length === lines[0].length));
    }
  }
  assert.match(wordmark(80, 40, true).join(''), /^[# ]+$/);
});

test('a long model id loses its suffix and vendor before its name is cut', () => {
  const id = 'nvidia/nemotron-3-ultra-550b-a55b:free';
  assert.equal(fitModel(id, 60), id);
  assert.equal(fitModel(id, 34), 'nvidia/nemotron-3-ultra-550b-a55b');
  assert.equal(fitModel(id, 28), 'nemotron-3-ultra-550b-a55b');
  assert.equal(fitStatus(`${id} | 1.5k ctx`, 40), 'nemotron-3-ultra-550b-a55b | 1.5k ctx');
});

test('hints are shown whole or not at all', () => {
  for (const width of [39, 45, 59, 99]) {
    for (const kind of ['chat', 'approval', 'question']) {
      const hint = hintFor(width, kind);
      assert.ok(hint && hint.length <= width);
    }
  }
});

test('a tool result sits on the right when it fits and below when it does not', () => {
  const event = {phase: 'completed', tool: 'run_command', arguments: {command: 'npm test'}, result: {exitCode: 0, success: true, stdout: 'all good'}};
  const wide = toolRow(event, 99);
  assert.equal(wide.inline, true);
  assert.equal(wide.failed, false);
  assert.equal(toolRow({...event, arguments: {command: 'npm run something quite long here'}}, 45).inline, false);
});

test('a failed or killed command is never marked as a success', () => {
  const run = result => toolRow({phase: 'completed', tool: 'run_command', arguments: {command: 'x'}, result}, 99);
  assert.equal(run({exitCode: 1, success: false, stderr: 'Error: no'}).failed, true);
  assert.equal(run({exitCode: 10, success: false}).failed, true);
  assert.equal(run({exitCode: null, success: false}).failed, true);
  assert.equal(toolRow({phase: 'denied', tool: 'write_file', arguments: {path: 'a'}}, 99).failed, true);
});

test('hidden characters cannot disguise what is being approved', () => {
  assert.equal(visible('ls\rrm x\u001b[8m\u202e'), 'ls?rm x?[8m?');
  assert.equal(visible('a\r\nb\tc'), 'a\nb  c');
});
