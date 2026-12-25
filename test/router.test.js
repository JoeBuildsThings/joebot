import test from 'node:test';
import assert from 'node:assert/strict';

process.env.JOEBOT_TIMEOUT_MS = '300';
process.env.JOEBOT_RETRIES = '0';
process.env.OPENROUTER_API_KEY = 'test';
for (const name of ['OPENROUTER_MODEL', 'OPENROUTER_FALLBACKS', 'JOEBOT_BASE_URL', 'JOEBOT_API_KEY', 'JOEBOT_MODEL', 'JOEBOT_FALLBACKS', 'JOEBOT_ALLOW_PAID']) {
  delete process.env[name];
}

const {generate, listModels} = await import('../server/ai/router.js');
const {buildModelList} = await import('../server/config/models.js');
const openrouter = await import('../server/ai/providers/chat.js');

// A real fetch holds a socket open; the fakes below do not, so keep the
// event loop alive while the unref'd timeout timers run.
const keepAlive = setInterval(() => {}, 1000);
test.after(() => clearInterval(keepAlive));

function hangingFetch(calls) {
  return (url, options = {}) => {
    calls.push(String(url));
    return new Promise((resolve, reject) => {
      options.signal?.addEventListener('abort', () => reject(options.signal.reason));
    });
  };
}

function okFetch(calls, payload = {model: 'z-ai/glm-5.3:free', choices: [{message: {content: 'hi'}}]}) {
  return async (url, options) => {
    calls.push({url: String(url), body: JSON.parse(options.body)});
    return {ok: true, status: 200, text: async () => JSON.stringify(payload)};
  };
}

function streamFetch(lines) {
  return async () => ({
    ok: true,
    status: 200,
    body: (async function* () {
      for (const line of lines) {
        yield new TextEncoder().encode(line);
      }
    })()
  });
}

test('by default every model is a free OpenRouter model, at most three', () => {
  const list = listModels();
  assert.ok(list.length >= 1 && list.length <= 3);
  for (const item of list) {
    assert.equal(item.provider, 'OpenRouter');
    assert.match(item.model, /:free$/);
  }
});

test('OPENROUTER_MODEL and OPENROUTER_FALLBACKS shape the list', () => {
  assert.deepEqual(
    buildModelList({OPENROUTER_MODEL: 'a:free', OPENROUTER_FALLBACKS: 'b:free, a:free ,c:free,d:free'}).map(item => item.model),
    ['a:free', 'b:free', 'c:free']
  );
  assert.deepEqual(buildModelList({OPENROUTER_MODEL: 'a:free', OPENROUTER_FALLBACKS: ''}).map(item => item.model), ['a:free']);
});

test('one request carries the whole fallback list and reports the model that answered', async () => {
  const calls = [];
  globalThis.fetch = okFetch(calls);
  const result = await generate({messages: [{role: 'user', content: 'which model are you'}]});
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].body.models, listModels().map(item => item.model));
  assert.equal(result.provider, 'OpenRouter');
  assert.equal(result.model, 'z-ai/glm-5.3:free');
  assert.match(calls[0].body.messages[0].content, /You run on OpenRouter, model /);
});

test('a preferred model goes first in the list', async () => {
  const calls = [];
  globalThis.fetch = okFetch(calls);
  const last = listModels().at(-1);
  await generate({messages: [{role: 'user', content: 'hi'}], prefer: last});
  assert.equal(calls[0].body.model, last.model);
  assert.equal(calls[0].body.models[0], last.model);
});

test('paid model ids are refused before any network call', async () => {
  globalThis.fetch = () => assert.fail('must not call the network');
  await assert.rejects(openrouter.generate({models: ['x:free', 'openai/gpt-oss-120b'], messages: []}), /not a free model/);
});

test('when no model answers the message is plain, and each one was asked once', async () => {
  const calls = [];
  globalThis.fetch = hangingFetch(calls);
  await assert.rejects(
    generate({messages: [{role: 'user', content: 'hi'}]}),
    error => error.code === 'MODEL_FAILED' && /did not answer within/.test(error.message)
  );
  assert.equal(calls.length, listModels().length);
});

test('OpenRouter is asked again without the model that stayed silent', async () => {
  const [first, ...rest] = listModels().map(item => item.model);
  const calls = [];
  const answer = okFetch(calls, {model: rest[0], choices: [{message: {content: 'hi'}}]});
  let silent = true;
  globalThis.fetch = (url, options) => {
    if (silent) {
      silent = false;
      return hangingFetch([])(url, options);
    }
    return answer(url, options);
  };
  const result = await generate({messages: [{role: 'user', content: 'hi'}]});
  assert.deepEqual(calls.map(call => call.body.models), [rest]);
  assert.equal(result.skipped, first);
});

test('OpenRouter tries its list itself when a model is busy, so it is asked once', async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return {ok: false, status: 503, headers: new Headers(), text: async () => '{"error":{"message":"no provider"}}'};
  };
  await assert.rejects(generate({messages: [{role: 'user', content: 'hi'}]}), /could not reach a model/);
  assert.equal(calls, 1);
});

test('a user cancel stops at once', async () => {
  globalThis.fetch = hangingFetch([]);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 50);
  await assert.rejects(
    generate({messages: [{role: 'user', content: 'hi'}], signal: controller.signal}),
    error => error.name === 'AbortError'
  );
});

test('the free tier rate limit explains the limit and the reset time', async () => {
  globalThis.fetch = async () => ({
    ok: false,
    status: 429,
    headers: new Headers({'x-ratelimit-reset': String(Date.UTC(2026, 0, 2, 0, 0))}),
    text: async () => JSON.stringify({error: {message: 'Rate limit exceeded: free-models-per-day'}})
  });
  await assert.rejects(generate({messages: [{role: 'user', content: 'hi'}]}), error => {
    assert.equal(error.status, 429);
    assert.match(error.message, /50 a day/);
    assert.match(error.message, /resets at 00:00 UTC/);
    return true;
  });
});

test('an upstream 429 says the model is busy, not that the user hit a limit', async () => {
  globalThis.fetch = async () => ({
    ok: false,
    status: 429,
    headers: new Headers(),
    text: async () => JSON.stringify({error: {
      message: 'Provider returned error',
      code: 429,
      metadata: {provider_name: 'Example', limit_source: 'upstream_provider_shared_pool'}
    }})
  });
  await assert.rejects(generate({messages: [{role: 'user', content: 'hi'}]}), error => {
    assert.equal(error.status, 429);
    assert.match(error.message, /busy/);
    assert.match(error.message, /not your daily limit/);
    assert.doesNotMatch(error.message, /50 a day/);
    return true;
  });
});

test('streaming skips keep alive comments and joins tool call pieces', async () => {
  globalThis.fetch = streamFetch([
    ': OPENROUTER PROCESSING\n\n',
    'data: {"model":"m:free","choices":[{"delta":{"content":"Hel"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"lo","tool_calls":[{"index":0,"id":"c1","function":{"name":"list_files","arguments":"{\\"pa"}}]}}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"th\\":\\".\\"}"}}]}}]}\n\n',
    'data: [DONE]\n\n'
  ]);
  const chunks = [];
  const result = await openrouter.generate({models: ['m:free'], messages: [], onText: text => chunks.push(text)});
  assert.equal(result.reply, 'Hello');
  assert.deepEqual(chunks, ['Hel', 'lo']);
  assert.equal(result.model, 'm:free');
  assert.deepEqual(JSON.parse(result.toolCalls[0].function.arguments), {path: '.'});
});

test('an error chunk after the 200 status is a failure, not an empty success', async () => {
  globalThis.fetch = streamFetch([
    'data: {"error":{"code":502,"message":"Provider disconnected"},"choices":[{"delta":{"content":""},"finish_reason":"error"}]}\n\n'
  ]);
  await assert.rejects(openrouter.generate({models: ['m:free'], messages: [], onText: () => {}}), /could not reach a model/);
});

test('a fallback answer names the model that was skipped', async () => {
  const calls = [];
  const [first, second] = listModels();
  globalThis.fetch = okFetch(calls, {model: second.model, choices: [{message: {content: 'hi'}}]});
  const result = await generate({messages: [{role: 'user', content: 'hi'}]});
  assert.equal(result.model, second.model);
  assert.equal(result.skipped, first.model);
});

test('exact sends one model and no fallback list', async () => {
  const calls = [];
  globalThis.fetch = okFetch(calls, {model: listModels()[1].model, choices: [{message: {content: 'ready'}}]});
  await generate({messages: [{role: 'user', content: 'hi'}], prefer: listModels()[1], exact: true});
  assert.equal(calls[0].body.model, listModels()[1].model);
  assert.equal(calls[0].body.models, undefined);
});
