import test from 'node:test';
import assert from 'node:assert/strict';

process.env.OPENROUTER_API_KEY = 'test';
process.env.OPENROUTER_API_KEY = 'test';

const {default: Agent} = await import('../cli/agent.js');
const keepAlive = setInterval(() => {}, 1000);

function respond(payload) {
  return {ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload)};
}
test.after(() => clearInterval(keepAlive));

test('abort cancels the model request in flight and the turn ends as stopped', async () => {
  let calls = 0;
  globalThis.fetch = (url, options) => {
    calls++;
    return new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason)));
  };
  const agent = new Agent();
  const started = Date.now();
  setTimeout(() => agent.abort(), 100);
  const result = await agent.ask('hello');
  assert.equal(result.stopped, true);
  assert.equal(calls, 1);
  assert.ok(Date.now() - started < 2000);
  assert.equal(agent.messages.at(-1).content, 'Stopped.');
});

test('abort kills a running shell command', {skip: process.platform === 'win32' && 'uses sleep from a POSIX shell'}, async () => {
  let step = 0;
  globalThis.fetch = async () => respond({choices: [{message: step++ === 0
      ? {content: '', tool_calls: [{id: 'c1', type: 'function', function: {name: 'run_command', arguments: '{"command":"sleep 20"}'}}]}
      : {content: 'after'}}]});
  const agent = new Agent({approveTool: async () => true});
  const started = Date.now();
  setTimeout(() => agent.abort(), 300);
  const result = await agent.ask('run it');
  assert.equal(result.stopped, true);
  assert.ok(Date.now() - started < 5000, `took ${Date.now() - started}ms`);
});

test('invalid JSON tool arguments are reported to the model and nothing runs', async () => {
  let step = 0;
  globalThis.fetch = async () => respond({choices: [{message: step++ === 0
      ? {content: '', tool_calls: [{id: 'c1', type: 'function', function: {name: 'write_file', arguments: '{"path": "x.txt", "content": '}}]}
      : {content: 'fixed'}}]});
  let approvals = 0;
  const agent = new Agent({approveTool: async () => { approvals++; return true; }});
  const result = await agent.ask('write it');
  assert.equal(result.reply, 'fixed');
  assert.equal(approvals, 0);
  const toolMessage = agent.messages.find(message => message.role === 'tool');
  assert.match(toolMessage.content, /not valid JSON/);
});

test('hitting the step limit returns a reply instead of throwing', async () => {
  let step = 0;
  globalThis.fetch = async () => respond({choices: [{message: {content: 'Looking.', tool_calls: [{id: 'x', type: 'function', function: {name: 'read_file', arguments: JSON.stringify({path: 'package.json', start_line: ++step})}}]}}]});
  const agent = new Agent();
  const result = await agent.ask('loop forever');
  assert.equal(result.stopped, true);
  assert.match(result.reply, /^Looking\.\n\nI stopped after 20 tool steps/);
  assert.equal(agent.messages.at(-1).role, 'assistant');
});
