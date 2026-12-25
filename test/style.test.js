import test from 'node:test';
import assert from 'node:assert/strict';
import {cleanDashes} from '../server/ai/style.js';

test('em and en dashes become commas, ranges become to', () => {
  assert.equal(cleanDashes('Arsenal lost \u2014 again.'), 'Arsenal lost, again.');
  assert.equal(cleanDashes('bursts\u2014your brain'), 'bursts, your brain');
  assert.equal(cleanDashes('pages 5\u201310'), 'pages 5 to 10');
  assert.equal(cleanDashes('roller\u2011coaster'), 'roller-coaster');
});

test('code is never touched', () => {
  const text = 'Run `a \u2014 b` then\n```\nx \u2014 y\n```\nok \u2014 done';
  assert.equal(cleanDashes(text), 'Run `a \u2014 b` then\n```\nx \u2014 y\n```\nok, done');
});

test('a dash right after inline code keeps its separator', () => {
  assert.equal(cleanDashes('`getTools()` \u2013 returns tools'), '`getTools()`, returns tools');
  assert.equal(cleanDashes('\u2014 starts a line'), 'starts a line');
});

test('names that start with a dot keep the comma before them', () => {
  for (const text of ['The folder holds one file, .mcp.json.', 'Ignore .env, .gitignore and node_modules.', 'a, b, ...', 'Really, ?']) {
    assert.equal(cleanDashes(text), text);
  }
  assert.equal(cleanDashes('one file \u2014 .env'), 'one file, .env');
  assert.equal(cleanDashes('gone \u2014.'), 'gone.');
  assert.equal(cleanDashes('first, \u2014 second'), 'first, second');
});
