import test from 'node:test';
import assert from 'node:assert/strict';

process.env.JOEBOT_TIMEOUT_MS = '300';
process.env.GROQ_API_KEY = 'test';
process.env.OPENROUTER_API_KEY = 'test';
delete process.env.PUTER_AUTH_TOKEN;
delete process.env.GEMINI_API_KEY;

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
