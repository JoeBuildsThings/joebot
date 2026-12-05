import test from 'node:test';
import assert from 'node:assert/strict';

const xai = await import('../server/ai/providers/xai.js');
const models = (await import('../server/config/models.js')).default;
const {firstConfigured} = await import('../server/config/models.js');

test('xAI refuses to run without a key and makes no request', async () => {
  delete process.env.XAI_API_KEY;
  globalThis.fetch = () => assert.fail('must not call the network');
  await assert.rejects(xai.generate({model: 'grok-build-0.1', messages: []}), /xAI API key is missing/);
});

test('xAI sends tools in OpenAI shape and returns the provider contract', async () => {
  process.env.XAI_API_KEY = 'test';
  let sent;
  globalThis.fetch = async (url, options) => {
    sent = {url: String(url), body: JSON.parse(options.body), auth: options.headers.Authorization};
    const payload = {
      choices: [{message: {content: '', tool_calls: [{id: 'c1', type: 'function', function: {name: 'list_files', arguments: '{}'}}]}}]
    };
    return {ok: true, status: 200, json: async () => payload};
  };
  const tools = [{type: 'function', function: {name: 'list_files', parameters: {type: 'object', properties: {}}}}];
  const result = await xai.generate({model: 'grok-build-0.1', messages: [{role: 'user', content: 'hi'}], tools, toolChoice: 'auto'});
  assert.equal(sent.url, 'https://api.x.ai/v1/chat/completions');
  assert.equal(sent.auth, 'Bearer test');
  assert.equal(sent.body.model, 'grok-build-0.1');
  assert.deepEqual(sent.body.tools, tools);
  assert.equal(sent.body.tool_choice, 'auto');
  assert.equal(result.toolCalls[0].function.name, 'list_files');
  assert.equal(result.reply, '');
});

test('streamed xAI text and tool calls are collected, and calls get an id', async () => {
  process.env.XAI_API_KEY = 'test';
  const lines = [
    'data: {"choices":[{"delta":{"content":"Good "}}]}',
    'data: {"choices":[{"delta":{"content":"evening"}}]}',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"name":"read_file","arguments":"{\\"path\\":"}}]}}]}',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"function":{"arguments":"\\"a.js\\"}"}}]}}]}',
    'data: [DONE]',
    ''
  ].join('\n');
  globalThis.fetch = async () => ({ok: true, status: 200, body: [new TextEncoder().encode(lines)]});
  const chunks = [];
  const result = await xai.generate({model: 'grok-build-0.1', messages: [], onText: text => chunks.push(text)});
  assert.equal(result.reply, 'Good evening');
  assert.deepEqual(chunks, ['Good ', 'evening']);
  assert.equal(result.toolCalls.length, 1);
  assert.equal(result.toolCalls[0].function.arguments, '{"path":"a.js"}');
  assert.ok(result.toolCalls[0].id.startsWith('xai_call_'));
});

test('an xAI error carries the status and the API message', async () => {
  process.env.XAI_API_KEY = 'test';
  globalThis.fetch = async () => ({
    ok: false,
    status: 403,
    text: async () => JSON.stringify({error: 'Your team has no credits'})
  });
  await assert.rejects(xai.generate({model: 'grok-build-0.1', messages: []}), /status 403: Your team has no credits/);
});

test('Grok is first in the list, and every entry names a real model', () => {
  assert.deepEqual(models.all[0], {provider: 'xai', model: 'grok-build-0.1', inputTokens: 60000});
  assert.ok(models.all.every(item => item.model && item.model !== 'default'));
});

test('an xAI error object without a message is shown as JSON, not [object Object]', async () => {
  process.env.XAI_API_KEY = 'test';
  globalThis.fetch = async () => ({
    ok: false,
    status: 400,
    text: async () => JSON.stringify({error: {code: 'bad_model'}})
  });
  await assert.rejects(xai.generate({model: 'grok-build-0.1', messages: []}), /status 400: \{"code":"bad_model"\}/);
});

test('the header model skips providers with no key', () => {
  delete process.env.XAI_API_KEY;
  process.env.GROQ_API_KEY = 'test';
  assert.equal(firstConfigured().provider, 'groq');
  process.env.XAI_API_KEY = 'test';
  assert.equal(firstConfigured().provider, 'xai');
});
