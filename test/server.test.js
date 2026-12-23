import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'joebot_web_'));
process.env.JOEBOT_DATA_DIR = data;
process.env.OPENROUTER_API_KEY = 'test';

const realFetch = globalThis.fetch;
const {default: app} = await import('../server/index.js');
const {listModels} = await import('../server/ai/router.js');

const server = app.listen(0, '127.0.0.1');
await new Promise(resolve => server.once('listening', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
test.after(() => {
  server.close();
  fs.rmSync(data, {recursive: true, force: true});
});

// Local requests use the real fetch; provider calls are captured.
function call(route, options = {}) {
  return realFetch(base + route, {...options, headers: {'Content-Type': 'application/json'}});
}

test('status lists the OpenRouter models from models.js, in order', async () => {
  const body = await (await call('/api/status')).json();
  assert.deepEqual(body.providers, listModels());
});

test('web chat reaches the provider with no tool schemas, so no tool can run outside the agent loop', async () => {
  const sent = [];
  globalThis.fetch = async (url, options) => {
    sent.push({url: String(url), body: JSON.parse(options.body)});
    const payload = {choices: [{message: {content: 'hello sir'}}]};
    return {ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload)};
  };
  try {
    const chat = await (await call('/api/chats', {method: 'POST', body: JSON.stringify({message: 'hi'})})).json();
    const res = await call(`/api/chats/${chat.id}/messages`, {method: 'POST', body: JSON.stringify({message: 'list my files'})});
    const reply = await res.json();
    assert.equal(reply.reply, 'hello sir');
    assert.ok(sent.length >= 1);
    for (const request of sent) {
      assert.equal(request.body.tools, undefined, `tools sent to ${request.url}`);
      assert.equal(request.body.tool_choice, undefined);
    }
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('a foreign Host header is refused', async () => {
  const http = await import('node:http');
  const status = await new Promise((resolve, reject) => {
    const req = http.request(`${base}/api/chats`, {headers: {Host: 'evil.example'}}, res => resolve(res.statusCode));
    req.on('error', reject);
    req.end();
  });
  assert.equal(status, 403);
});

test('another website cannot send requests, and a missing chat is a 404', async () => {
  const from = Origin => realFetch(`${base}/api/chats`, {method: 'POST', headers: {Origin, 'Content-Type': 'text/plain'}, body: 'x'});
  assert.equal((await from('https://example.com')).status, 403);
  assert.equal((await from('null')).status, 403);
  assert.equal((await from(base)).status, 201);
  const renamed = await realFetch(`${base}/api/chats/nope`, {method: 'PATCH', headers: {'Content-Type': 'application/json'}, body: '{"title":"x"}'});
  assert.equal(renamed.status, 404);
});
