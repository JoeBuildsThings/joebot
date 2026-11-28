import test from 'node:test';
import assert from 'node:assert/strict';
import {setLastUserText, pickQuery} from '../server/tools/exactquery.js';
import {searchWeb} from '../server/tools/websearch.js';

test('the raw typed text is used unchanged, including search prefixes', () => {
  setLastUserText('  please search for latest Node LTS version  ');
  assert.equal(pickQuery('node lts'), 'please search for latest Node LTS version');
  setLastUserText('x'.repeat(300));
  assert.equal(pickQuery('short'), 'x'.repeat(300));
  setLastUserText('');
  assert.equal(pickQuery('model words'), 'model words');
});

test('the request body carries the exact text and a repeat search is reused', async () => {
  process.env.TAVILY_API_KEY = 'test';
  const bodies = [];
  globalThis.fetch = async (url, options) => {
    bodies.push(JSON.parse(options.body));
    return {ok: true, status: 200, json: async () => ({results: [{title: 't', url: 'u', content: 'c'}]})};
  };
  setLastUserText('Who won the 2026 World Cup?');
  await searchWeb('2026 world cup winner');
  const again = await searchWeb('world cup 2026 champion');
  assert.equal(bodies.length, 1);
  assert.equal(bodies[0].query, 'Who won the 2026 World Cup?');
  assert.match(again.note, /reused/);
});
