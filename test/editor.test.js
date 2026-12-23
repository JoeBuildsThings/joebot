import test from 'node:test';
import assert from 'node:assert/strict';
import {cleanPaste, continueLine, editorRows, insert, lineEnd, lineStart, moveLine} from '../cli/tui/editor.js';
import {bandLines} from '../cli/tui/components.jsx';

const code = 'def f(x):\n    if x:\n        return 1\n';

test('pasted code keeps its lines and spaces and loses control characters', () => {
  assert.equal(cleanPaste(code.replaceAll('\n', '\r\n')), code);
  assert.equal(cleanPaste('a\rb\tc'), 'a\nb\tc');
  assert.equal(cleanPaste('\u001b[31mred\u001b[0m\u0007'), 'red');
  assert.deepEqual(insert({text: 'ab', cursor: 1}, 'X\nY'), {text: 'aX\nYb', cursor: 4});
});

test('a backslash before Enter starts a new line', () => {
  assert.deepEqual(continueLine({text: 'one\\', cursor: 4}), {text: 'one\n', cursor: 4});
  assert.equal(continueLine({text: 'one', cursor: 3}), null);
  assert.equal(continueLine({text: '', cursor: 0}), null);
});

test('the cursor moves by line and stops at the ends', () => {
  const text = 'long line\nab\nlast one';
  assert.deepEqual(moveLine({text, cursor: 7}, 1), {text, cursor: 12});
  assert.deepEqual(moveLine({text, cursor: 12}, -1), {text, cursor: 2});
  assert.equal(moveLine({text, cursor: 3}, -1), null);
  assert.equal(moveLine({text, cursor: 15}, 1), null);
  assert.equal(lineStart({text, cursor: 11}).cursor, 10);
  assert.equal(lineEnd({text, cursor: 10}).cursor, 12);
  assert.deepEqual(moveLine({text: '\nx', cursor: 0}, 1), {text: '\nx', cursor: 1});
  assert.deepEqual(moveLine({text: '\nx', cursor: 1}, -1), {text: '\nx', cursor: 0});
});

test('the drawn rows always show the cursor once and never grow past the room', () => {
  const text = `${'word '.repeat(30)}\n\n\tcode \u{1F600}\n${'x'.repeat(50)}`;
  for (let cursor = 0; cursor <= text.length; cursor++) {
    const {view, above, below} = editorRows({text, cursor}, 20, 5);
    assert.ok(view.length <= 5);
    assert.equal(view.filter(row => row.cursor !== null).length, 1, `cursor ${cursor}`);
    assert.ok(above >= 0 && below >= 0);
    for (const row of view) {
      assert.ok((row.before + (row.cursor || '') + row.after).length <= 21);
    }
  }
  assert.deepEqual(editorRows({text: 'ab', cursor: 1}, 20, 5).view, [{before: 'a', cursor: 'b', after: ''}]);
});

test('a sent message with several lines keeps its shape and is not endless', () => {
  const rows = bandLines(code, 40).map(row => row.slice(3).trimEnd());
  assert.deepEqual(rows, ['def f(x):', '    if x:', '        return 1']);
  const long = bandLines('a\n'.repeat(50), 40, 5);
  assert.equal(long.length, 5);
  assert.match(long.at(-1), /46 more lines/);
});
