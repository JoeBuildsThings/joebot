import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import {setTimeout as sleep} from 'node:timers/promises';
import {promisify} from 'node:util';

// A real service on this machine, because what matters here is when the
// pieces of an answer arrive. Each test says how each model behaves.
let models = {};
const asked = [];
const server = http.createServer((request, response) => {
  let text = '';
  request.on('data', chunk => (text += chunk)).on('end', () => {
    const body = JSON.parse(text);
    asked.push(body.model);
    models[body.model](response, body);
  });
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
test.after(() => {
  server.closeAllConnections();
  server.close();
});
test.beforeEach(() => (asked.length = 0));

const LIMIT_MS = 600;
Object.assign(process.env, {
  JOEBOT_BASE_URL: `http://127.0.0.1:${server.address().port}/v1`,
  JOEBOT_API_KEY: '',
  JOEBOT_MODEL: 'first',
  JOEBOT_FALLBACKS: 'second',
  JOEBOT_TIMEOUT_MS: String(LIMIT_MS)
});
const {generate} = await import('../server/ai/router.js');
const messages = [{role: 'user', content: 'hi'}];

const piece = content => `data: ${JSON.stringify({choices: [{delta: {content}}]})}\n\n`;
const end = 'data: [DONE]\n\n';

// Takes half as long again as the limit in all, but is never quiet for long.
async function slowly(response, body) {
  if (!body.stream) {
    await sleep(LIMIT_MS * 1.5);
    response.writeHead(200, {'content-type': 'application/json'});
    response.end(JSON.stringify({choices: [{message: {content: 'word '.repeat(15)}}]}));
    return;
  }
  for (let i = 0; i < 15; i++) {
    response.write(piece('word '));
    await sleep(LIMIT_MS / 10);
  }
  response.end(end);
}
const quickly = response => response.end(piece('from the backup') + end);
const never = () => {};
// If the clock ever breaks, a silent model would hang the test run for good.
const bounded = {timeout: LIMIT_MS * 20};
const halfway = response => response.write(piece('Half an ans'));

test('a long answer is not cut off while it is still arriving', async () => {
  models = {first: slowly};
  let shown = '';
  const result = await generate({messages, onText: text => (shown += text), onReset: () => assert.fail('the text was wiped')});
  assert.equal(result.reply, 'word '.repeat(15));
  assert.equal(shown, result.reply);
});

test('a long answer is not cut off when nothing shows it as it arrives', async () => {
  models = {first: slowly};
  assert.equal((await generate({messages})).reply, 'word '.repeat(15));
});

test('a model that never answers gives way to the next one', bounded, async () => {
  models = {first: never, second: quickly};
  const result = await generate({messages});
  assert.equal(result.reply, 'from the backup');
  assert.equal(result.skipped, 'first');
  assert.deepEqual(asked, ['first', 'second']);
});

test('a model that stops halfway gives way too, and its half answer is taken back', bounded, async () => {
  models = {first: halfway, second: quickly};
  let shown = '';
  const result = await generate({messages, onText: text => (shown += text), onReset: () => (shown = '')});
  assert.equal(result.model, 'second');
  assert.equal(shown, 'from the backup');
});

test('a silent model is not waited for again while the other one is busy', bounded, async () => {
  let tries = 0;
  const busyOnce = response => {
    if (tries++) {
      return quickly(response);
    }
    response.writeHead(503, {'retry-after': '0'});
    response.end('{}');
  };
  models = {first: never, second: busyOnce};
  assert.equal((await generate({messages})).model, 'second');
  assert.deepEqual(asked, ['first', 'second', 'second']);
});

test('when every model is silent the error says how it went, and nobody is asked twice', bounded, async () => {
  models = {first: never, second: never};
  await assert.rejects(generate({messages}), /did not answer within/);
  assert.deepEqual(asked, ['first', 'second']);
  models = {first: never, second: halfway};
  await assert.rejects(generate({messages}), /stopped in the middle/);
});

test('a sign of life that carries no answer does not count as one', bounded, async () => {
  models = {
    first(response) {
      const timer = setInterval(() => response.write(': still working\n\n'), LIMIT_MS / 10);
      response.on('close', () => clearInterval(timer));
    },
    second: quickly
  };
  assert.equal((await generate({messages})).model, 'second');
});

test('a limit too long for a timer means a long wait, not none', bounded, async () => {
  models = {first: quickly};
  const child = promisify(execFile)(process.execPath, [path.resolve('bin/joebot.js'), '-p', 'hi'], {env: {...process.env, JOEBOT_TIMEOUT_MS: '9999999999'}});
  child.child.stdin.end();
  assert.equal((await child).stdout, 'from the backup\n');
});
