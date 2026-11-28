import test from 'node:test';
import assert from 'node:assert/strict';
import {searchCode} from '../server/tools/search.js';

test('search_code refuses paths outside the project', async () => {
  await assert.rejects(searchCode('root', '../'), /outside the allowed/);
  await assert.rejects(searchCode('root', '/etc'), /outside the allowed/);
});

test('search_code still finds text inside the project', async () => {
  const result = await searchCode('fitMessages', 'server');
  assert.ok(result.matches.some(match => match.file === 'server/ai/context.js'));
});
