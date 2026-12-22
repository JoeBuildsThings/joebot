import test from 'node:test';
import assert from 'node:assert/strict';

// A separate file: settings are read once, when the modules load.
Object.assign(process.env, {
  JOEBOT_BASE_URL: 'https://example.com/v1',
  JOEBOT_API_KEY: 'k',
  JOEBOT_MODEL: 'first',
  JOEBOT_FALLBACKS: 'second'
});
const {generate} = await import('../server/ai/router.js');
const messages = [{role: 'user', content: 'hi'}];

function answers(byModel) {
  const asked = [];
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    asked.push(body.model);
    assert.equal(body.models, undefined);
    const status = byModel[body.model];
    return status === 200
      ? {ok: true, status, text: async () => JSON.stringify({model: `${body.model}-2026`, choices: [{message: {content: 'ok'}}]})}
      : {ok: false, status, headers: new Headers(), text: async () => '{"error":{"message":"no"}}'};
  };
  return asked;
}

test('a busy model on a plain endpoint falls back to the next one', async () => {
  const asked = answers({first: 429, second: 200});
  const result = await generate({messages});
  assert.deepEqual(asked, ['first', 'second']);
  assert.equal(result.model, 'second');
  assert.equal(result.skipped, 'first');
  assert.equal(result.provider, 'example.com');
});

test('a rejected key is not retried on every model', async () => {
  const asked = answers({first: 401, second: 200});
  await assert.rejects(generate({messages}), /rejected the API key/);
  assert.deepEqual(asked, ['first']);
});

test('a renamed answer from the first model is not reported as a fallback', async () => {
  answers({first: 200, second: 200});
  assert.equal((await generate({messages})).skipped, null);
});
