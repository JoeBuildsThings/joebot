import test from 'node:test';
import assert from 'node:assert/strict';
import {cleanDashes} from '../server/ai/style.js';

test('em and en dashes become commas, ranges become to', () => {
  assert.equal(cleanDashes('Arsenal lost — again.'), 'Arsenal lost, again.');
  assert.equal(cleanDashes('bursts—your brain'), 'bursts, your brain');
  assert.equal(cleanDashes('pages 5–10'), 'pages 5 to 10');
  assert.equal(cleanDashes('roller‑coaster'), 'roller-coaster');
});

test('code is never touched', () => {
  const text = 'Run `a — b` then\n```\nx — y\n```\nok — done';
  assert.equal(cleanDashes(text), 'Run `a — b` then\n```\nx — y\n```\nok, done');
});
