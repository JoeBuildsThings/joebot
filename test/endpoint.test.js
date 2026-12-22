import test from 'node:test';
import assert from 'node:assert/strict';
import {readEndpoint} from '../server/config/endpoint.js';
import {buildModelList} from '../server/config/models.js';
import {generate, quota} from '../server/ai/providers/chat.js';
import {mergeEnv, unsafeValue} from '../scripts/envfile.mjs';

const custom = {JOEBOT_BASE_URL: 'https://api.groq.com/openai/v1/', JOEBOT_API_KEY: 'k', JOEBOT_MODEL: 'some/model'};

function capture(payload = {choices: [{message: {content: 'hi'}}]}) {
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({url: String(url), headers: options.headers, body: JSON.parse(options.body)});
    return {ok: true, status: 200, text: async () => JSON.stringify(payload)};
  };
  return calls;
}

test('with only an OpenRouter key nothing changes for existing users', () => {
  const endpoint = readEndpoint({OPENROUTER_API_KEY: 'k'});
  assert.equal(endpoint.name, 'OpenRouter');
  assert.equal(endpoint.base, 'https://openrouter.ai/api/v1');
  assert.equal(endpoint.key, 'k');
  assert.equal(endpoint.problem, null);
});

test('any address, key and model can be plugged in', async () => {
  const endpoint = readEndpoint(custom);
  assert.equal(endpoint.name, 'Groq');
  assert.equal(endpoint.problem, null);
  const calls = capture();
  await generate({
    endpoint,
    models: ['some/model'],
    messages: [{role: 'tool', tool_call_id: 'c1', name: 'list_files', content: '[]'}]
  });
  assert.equal(calls[0].url, 'https://api.groq.com/openai/v1/chat/completions');
  assert.equal(calls[0].headers.Authorization, 'Bearer k');
  assert.equal(calls[0].headers['HTTP-Referer'], undefined);
  assert.equal(calls[0].body.model, 'some/model');
  assert.deepEqual(calls[0].body.messages[0], {role: 'tool', tool_call_id: 'c1', content: '[]'});
});

test('an OpenRouter key is never sent to another service', () => {
  const endpoint = readEndpoint({JOEBOT_BASE_URL: 'https://example.com/v1', OPENROUTER_API_KEY: 'secret', JOEBOT_MODEL: 'm'});
  assert.equal(endpoint.key, '');
  assert.match(endpoint.problem, /No API key is set for example\.com/);
});

test('a pasted chat address is trimmed to its base', () => {
  assert.equal(readEndpoint({JOEBOT_BASE_URL: 'https://example.com/v1/chat/completions'}).base, 'https://example.com/v1');
});

test('plain http is only allowed on this machine or a private network', () => {
  for (const url of ['http://localhost:11434/v1', 'http://127.0.0.1:1234/v1', 'http://192.168.1.20:11434/v1', 'http://[::1]:8000/v1']) {
    const endpoint = readEndpoint({JOEBOT_BASE_URL: url, JOEBOT_MODEL: 'm'});
    assert.equal(endpoint.problem, null, url);
    assert.equal(endpoint.local, true, url);
  }
  for (const url of ['http://example.com/v1', 'http://localhost.evil.example/v1', 'http://10.evil.example/v1', 'http://172.32.0.1/v1']) {
    assert.match(readEndpoint({JOEBOT_BASE_URL: url, JOEBOT_API_KEY: 'k', JOEBOT_MODEL: 'm'}).problem, /must use https/, url);
  }
});

test('bad settings are explained instead of crashing the start', async () => {
  for (const [url, message] of [['not a url', /not a valid address/], ['file:///etc/passwd', /must start with/], ['https://u:p@example.com', /user name and password/]]) {
    assert.match(readEndpoint({JOEBOT_BASE_URL: url}).problem, message);
  }
  const endpoint = readEndpoint({...custom, JOEBOT_MODEL: ''});
  assert.match(endpoint.problem, /No model is set for Groq/);
  globalThis.fetch = () => assert.fail('must not call the network');
  await assert.rejects(generate({endpoint, models: ['x'], messages: []}), /No model is set/);
});

test('paid models need JOEBOT_ALLOW_PAID on OpenRouter only', async () => {
  capture();
  const env = {OPENROUTER_API_KEY: 'k'};
  await assert.rejects(generate({endpoint: readEndpoint(env), models: ['openai/x'], messages: []}), /JOEBOT_ALLOW_PAID/);
  await generate({endpoint: readEndpoint({...env, JOEBOT_ALLOW_PAID: '1'}), models: ['openai/x'], messages: []});
  await generate({endpoint: readEndpoint(custom), models: ['openai/x'], messages: []});
});

test('model lists follow the service', () => {
  const names = env => buildModelList(env).map(item => item.model);
  assert.deepEqual(names({...custom, JOEBOT_FALLBACKS: 'b, c'}), ['some/model', 'b', 'c']);
  assert.deepEqual(names(custom), ['some/model']);
  assert.deepEqual(names({JOEBOT_MODEL: 'z:free', OPENROUTER_MODEL: 'old:free', JOEBOT_FALLBACKS: ''}), ['z:free']);
  assert.ok(names({}).every(id => id.endsWith(':free')));
});

test('parallel tool calls that share an index stay separate and keep their signature', async () => {
  const piece = (id, name, extra) => ({index: 0, id, ...extra, function: {name, arguments: '{}'}});
  const event = {choices: [{delta: {tool_calls: [piece('a', 'list_files', {extra_content: {google: {thought_signature: 's'}}}), piece('b', 'read_file')]}}]};
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    body: (async function* () {
      yield new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`);
    })()
  });
  const {toolCalls} = await generate({endpoint: readEndpoint(custom), models: ['m'], messages: [], onText: () => {}});
  assert.deepEqual(toolCalls.map(call => [call.id, call.function.name, call.function.arguments]), [['a', 'list_files', '{}'], ['b', 'read_file', '{}']]);
  assert.equal(toolCalls[0].extra_content.google.thought_signature, 's');
});

test('a service that ignores streaming still gets its answer through', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({choices: [{message: {content: 'whole'}}]}), {headers: {'content-type': 'application/json'}});
  const chunks = [];
  const result = await generate({endpoint: readEndpoint(custom), models: ['m'], messages: [], onText: text => chunks.push(text)});
  assert.equal(result.reply, 'whole');
  assert.deepEqual(chunks, ['whole']);
});

test('failures name the service in use', async () => {
  globalThis.fetch = async () => ({ok: false, status: 401, text: async () => '{"error":{"message":"bad key sk_live_1"}}'});
  await assert.rejects(generate({endpoint: readEndpoint(custom), models: ['m'], messages: []}), error => {
    assert.equal(error.message, 'Groq rejected the API key. Check JOEBOT_API_KEY in .env.');
    return true;
  });
  assert.deepEqual(await quota({endpoint: readEndpoint(custom)}), {unsupported: true, name: 'Groq'});
});

test('setup edits .env without losing other settings', () => {
  const before = '# mine\nTAVILY_API_KEY=t\nJOEBOT_MODEL=old\nJOEBOT_MODEL=older\nJOEBOT_BASE_URL=x\n';
  const after = mergeEnv(before, {JOEBOT_MODEL: 'new', JOEBOT_BASE_URL: null, JOEBOT_API_KEY: 'k'});
  assert.equal(after, '# mine\nTAVILY_API_KEY=t\nJOEBOT_MODEL=new\nJOEBOT_API_KEY=k\n');
  assert.equal(unsafeValue('sk_abc:free/1.2'), false);
  assert.equal(unsafeValue('a b'), true);
  assert.equal(unsafeValue('a#b'), true);
});
