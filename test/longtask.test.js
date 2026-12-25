import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// A separate file: Joebot works in the folder it starts in and reads its
// settings once, and this test writes files.
const LIMIT = 20000;
const home = process.cwd();
const project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'joebot_long_')));
Object.assign(process.env, {
  JOEBOT_BASE_URL: 'https://example.com/v1',
  JOEBOT_API_KEY: 'k',
  JOEBOT_MODEL: 'm',
  JOEBOT_FALLBACKS: '',
  JOEBOT_INPUT_TOKENS: String(LIMIT),
  JOEBOT_DATA_DIR: path.join(project, 'data')
});
process.chdir(project);
const {default: Agent} = await import('../cli/agent.js');
const {estimateTokens} = await import('../server/ai/context.js');
test.after(() => {
  process.chdir(home);
  fs.rmSync(project, {recursive: true, force: true});
});

test('a task that writes twelve files never sends more than the limit, and history keeps every step', async () => {
  const page = i => `${i} ${'word '.repeat(2400)}`;
  const sent = [];
  globalThis.fetch = async (url, options) => {
    const i = sent.push(options.body) - 1;
    const message = i < 12
      ? {content: null, reasoning: `why ${i}`, tool_calls: [{id: `w${i}`, type: 'function', function: {name: 'write_file', arguments: JSON.stringify({path: `page${i}.html`, content: page(i)})}}]}
      : {content: 'done'};
    return {ok: true, status: 200, text: async () => JSON.stringify({model: 'm', choices: [{message}]})};
  };
  const agent = new Agent({approveTool: async () => true});
  assert.equal((await agent.ask('build the site')).reply, 'done');
  assert.equal(sent.length, 13);
  for (const [i, body] of sent.entries()) {
    assert.ok(estimateTokens(body) <= LIMIT, `request ${i + 1} holds ${estimateTokens(body)} tokens`);
  }
  assert.match(JSON.parse(sent.at(-1)).messages[1].content, /earlier steps of this task were left out/);
  assert.equal(fs.readFileSync(path.join(project, 'page0.html'), 'utf8'), page(0));
  assert.equal(agent.messages.filter(message => message.tool_calls).length, 12);
  assert.equal(agent.messages[0].content, 'build the site');
});
