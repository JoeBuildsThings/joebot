import test from 'node:test';
import assert from 'node:assert/strict';
import {setLastUserText} from '../server/tools/exactquery.js';
import {searchWeb} from '../server/tools/websearch.js';

process.env.TAVILY_API_KEY = 'test';
const sent = [];
globalThis.fetch = async (url, options) => {
  sent.push(JSON.parse(options.body).query);
  return {ok: true, status: 200, json: async () => ({results: [{title: 't', url: 'u', content: 'c'}]})};
};
const ask = async (typed, ...queries) => {
  sent.length = 0;
  setLastUserText(typed);
  for (const query of queries) {
    await searchWeb(query);
  }
  return [...sent];
};

test('a message that asks for a search goes out exactly as typed', async () => {
  assert.deepEqual(await ask('  please search for latest Node LTS version  ', 'node lts'), ['please search for latest Node LTS version']);
  assert.deepEqual(await ask('Google who won the 2026 World Cup', 'x'), ['Google who won the 2026 World Cup']);
});

test('any other message uses the query the model wrote', async () => {
  assert.deepEqual(await ask('yes go ahead', 'express 5 error handling'), ['express 5 error handling']);
  assert.deepEqual(await ask('search the code for retries', 'node fetch retry'), ['node fetch retry']);
  assert.deepEqual(await ask('', 'model words'), ['model words']);
});

test('a second search in one message uses new words, and a repeat is reused', async () => {
  assert.deepEqual(await ask('look up ink releases', 'ink', 'ink 7 changelog', 'ink 7 changelog'), ['look up ink releases', 'ink 7 changelog']);
});

test('a query holding a key is never sent', async () => {
  await assert.rejects(ask('fix it', 'why is sk-abcdefghijklmnopqrstuvwx refused'), /key or password/);
  assert.deepEqual(sent, []);
});
