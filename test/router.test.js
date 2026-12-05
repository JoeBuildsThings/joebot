import test from 'node:test';
import assert from 'node:assert/strict';

process.env.JOEBOT_TIMEOUT_MS = '300';
process.env.GROQ_API_KEY = 'test';
process.env.OPENROUTER_API_KEY = 'test';
delete process.env.PUTER_AUTH_TOKEN;
delete process.env.GEMINI_API_KEY;
delete process.env.XAI_API_KEY;
delete process.env.XAI_MODEL;

const {generate} = await import('../server/ai/router.js');

// A real fetch holds a socket open; the fake below does not, so keep the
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

test('a hung provider times out and the router fails over', async () => {
  const calls = [];
  globalThis.fetch = hangingFetch(calls);
  const started = Date.now();
  await assert.rejects(
    generate({messages: [{role: 'user', content: 'hi'}]}),
    error => error.code === 'ALL_PROVIDERS_FAILED' && /timed out/.test(error.message)
  );
  assert.ok(calls.some(url => url.includes('groq')));
  assert.ok(calls.some(url => url.includes('openrouter')));
  assert.ok(Date.now() - started < 3000);
});

test('a user cancel stops at once and tries no other provider', async () => {
  const calls = [];
  globalThis.fetch = hangingFetch(calls);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 50);
  await assert.rejects(
    generate({messages: [{role: 'user', content: 'hi'}], signal: controller.signal}),
    error => error.name === 'AbortError'
  );
  assert.equal(calls.length, 1);
});

test('OpenRouter refuses paid model ids', async () => {
  const openrouter = await import('../server/ai/providers/openrouter.js');
  globalThis.fetch = () => assert.fail('must not call the network');
  await assert.rejects(openrouter.generate({model: 'openai/gpt-oss-120b', messages: []}), /not a free model/);
});

function okFetch(calls) {
  return async (url, options) => {
    calls.push({url: String(url), body: JSON.parse(options.body)});
    const payload = {choices: [{message: {content: 'hi'}}]};
    return {ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload)};
  };
}

test('the system prompt names the provider and model actually answering', async () => {
  const calls = [];
  globalThis.fetch = okFetch(calls);
  const result = await generate({messages: [{role: 'user', content: 'which model are you'}]});
  const system = calls[0].body.messages[0].content;
  assert.equal(result.provider, 'groq');
  assert.match(system, /provider groq, model openai\/gpt-oss-120b/);
});

test('a preferred model is tried first', async () => {
  const {listModels} = await import('../server/ai/router.js');
  const calls = [];
  globalThis.fetch = okFetch(calls);
  const openrouter = listModels().find(item => item.provider === 'openrouter');
  const result = await generate({messages: [{role: 'user', content: 'hi'}], prefer: openrouter});
  assert.equal(result.provider, 'openrouter');
  assert.match(calls[0].body.messages[0].content, /provider openrouter/);
});

test('an HTML error page from OpenRouter gives a readable error', async () => {
  const openrouter = await import('../server/ai/providers/openrouter.js');
  globalThis.fetch = async () => ({ok: false, status: 502, text: async () => '<html><body>Bad gateway</body></html>'});
  await assert.rejects(
    openrouter.generate({model: 'x:free', messages: []}),
    /status 502: <html><body>Bad gateway/
  );
});

test('streamed Groq tool calls always get an id', async () => {
  const groq = await import('../server/ai/providers/groq.js');
  const lines = [
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"list_files","arguments":"{}"}}]}}]}',
    'data: [DONE]',
    ''
  ].join('\n');
  globalThis.fetch = async () => ({ok: true, status: 200, body: [new TextEncoder().encode(lines)]});
  const result = await groq.generate({model: 'm', messages: [], onText: () => {}});
  assert.equal(result.toolCalls.length, 1);
  assert.ok(result.toolCalls[0].id);
});

test('providers with no key are skipped quietly and never called', async () => {
  const calls = [];
  globalThis.fetch = okFetch(calls);
  const result = await generate({messages: [{role: 'user', content: 'hi'}]});
  assert.equal(result.provider, 'groq');
  assert.deepEqual(result.failures, []);
  assert.ok(calls.every(call => !call.url.includes('x.ai')));
});

test('a fallback reports why the preferred provider failed', async () => {
  const {listModels} = await import('../server/ai/router.js');
  const openrouter = listModels().find(item => item.provider === 'openrouter');
  globalThis.fetch = async (url, options) => {
    if (String(url).includes('openrouter')) {
      return {ok: false, status: 429, text: async () => JSON.stringify({error: {message: 'Rate limited'}})};
    }
    const payload = {choices: [{message: {content: 'hi'}}]};
    return {ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload)};
  };
  const result = await generate({messages: [{role: 'user', content: 'hi'}], prefer: openrouter});
  assert.equal(result.provider, 'groq');
  assert.match(result.failures[0], /^openrouter: .*Rate limited/);
});

test('when everything fails, providers with no key are named', async () => {
  globalThis.fetch = async () => ({ok: false, status: 500, text: async () => 'down', json: async () => ({})});
  await assert.rejects(
    generate({messages: [{role: 'user', content: 'hi'}]}),
    error => error.code === 'ALL_PROVIDERS_FAILED' && /no key set for xai, gemini, puter/.test(error.message)
  );
});
