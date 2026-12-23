import test from 'node:test';
import assert from 'node:assert/strict';

// A separate file: settings are read once, when the modules load.
Object.assign(process.env, {JOEBOT_BASE_URL: 'https://example.com/v1', JOEBOT_API_KEY: 'k', JOEBOT_MODEL: 'thinker', JOEBOT_FALLBACKS: 'spare', JOEBOT_INPUT_TOKENS: '100000'});
const {default: Agent} = await import('../cli/agent.js');
const chat = await import('../server/ai/providers/chat.js');
const {readEndpoint} = await import('../server/config/endpoint.js');

const list = {id: 'c1', type: 'function', function: {name: 'list_files', arguments: '{}'}};

// Answers each request with the next step: a message, a status, or a function.
function script(steps) {
  const bodies = [];
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(options.body);
    bodies.push(body);
    let step = steps[bodies.length - 1];
    step = typeof step === 'function' ? step(body) : step;
    if (step.status) {
      return {ok: false, status: step.status, headers: new Headers(step.headers), text: async () => JSON.stringify({error: {message: step.message || 'no'}})};
    }
    const {finish = 'stop', ...message} = step;
    return {ok: true, status: 200, text: async () => JSON.stringify({model: body.model, choices: [{message, finish_reason: finish}]})};
  };
  return bodies;
}
const assistant = body => body.messages.find(message => message.role === 'assistant');

test('thinking goes back with the tool result under the name it came with', async () => {
  for (const field of ['reasoning_content', 'reasoning']) {
    const bodies = script([{content: null, [field]: 'because', tool_calls: [list]}, {content: 'ok'}]);
    await new Agent().ask('x');
    assert.equal(assistant(bodies[1])[field], 'because');
    assert.equal('thinking' in assistant(bodies[1]), false);
  }
});

test('thinking never goes to another service, or to another model that did not write it', async () => {
  const messages = [{role: 'assistant', content: 'a', thinking: {service: 'https://other.example/v1', asked: 'thinker', model: 'thinker', field: 'reasoning', value: 'x'}}];
  let bodies = script([{content: 'ok'}]);
  await chat.generate({models: ['thinker'], messages});
  assert.deepEqual(bodies[0].messages, [{role: 'assistant', content: 'a'}]);
  messages[0].thinking.service = 'https://example.com/v1';
  bodies = script([{content: 'ok'}, {content: 'ok'}]);
  await chat.generate({models: ['spare'], messages});
  assert.equal(bodies[0].messages[0].reasoning, undefined);
  await chat.generate({models: ['thinker'], messages});
  assert.equal(bodies[1].messages[0].reasoning, 'x');
});

test('a service that refuses the thinking field is asked without it, once', async () => {
  const strict = body => (body.messages.some(message => message.reasoning) ? {status: 400} : {content: null, reasoning: 'r', tool_calls: [list]});
  const bodies = script([strict, strict, strict, {content: 'done'}]);
  assert.equal((await new Agent().ask('x')).reply, 'done');
  assert.equal(bodies.length, 4);
  assert.equal(bodies[1].messages.some(message => message.reasoning), true);
  assert.equal(bodies[2].messages.some(message => message.reasoning), false);
  assert.equal(bodies[3].messages.some(message => message.reasoning), false);
});

test('streamed reasoning blocks are joined, and signed ones kept apart', async () => {
  const endpoint = readEndpoint({OPENROUTER_API_KEY: 'k'});
  const pieces = [
    {reasoning: 'ab', reasoning_details: [{type: 'reasoning.text', index: 0, text: 'a', signature: null}]},
    {reasoning_details: [{type: 'reasoning.text', index: 0, text: 'b'}]},
    {reasoning_details: [{type: 'reasoning.text', index: 0, signature: 'sig'}]},
    {reasoning_details: [{type: 'reasoning.encrypted', index: 1, data: 'zzz'}]},
    {content: 'hi'}
  ];
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    body: (async function* () {
      for (const delta of pieces) {
        yield new TextEncoder().encode(`data: ${JSON.stringify({model: 'm:free', choices: [{delta}]})}\n\n`);
      }
      yield new TextEncoder().encode('data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\n');
    })()
  });
  const result = await chat.generate({models: ['m:free'], messages: [], onText() {}, endpoint});
  assert.equal(result.cutOff, true);
  assert.equal(result.thinking.field, 'reasoning_details');
  assert.deepEqual(result.thinking.value, [
    {type: 'reasoning.text', index: 0, text: 'ab', signature: 'sig'},
    {type: 'reasoning.encrypted', index: 1, data: 'zzz'}
  ]);
});

test('a busy service is tried again after the wait it asks for', async () => {
  const busy = {status: 429, headers: {'retry-after': '0'}};
  const bodies = script([{content: null, tool_calls: [list]}, busy, busy, {content: 'made it'}]);
  const notes = [];
  const agent = new Agent({onTool: event => event.phase === 'note' && notes.push(event.text)});
  const result = await agent.ask('x');
  assert.equal(result.reply, 'made it');
  assert.deepEqual(bodies.map(body => body.model), ['thinker', 'thinker', 'spare', 'thinker']);
  assert.match(notes[0], /at its limit. Trying again in 1 second\./);
});

test('waiting is pointless for a daily limit, a long wait or a refused key', async () => {
  for (const step of [{status: 429, message: 'free-models-per-day'}, {status: 429, headers: {'retry-after': '3600'}}, {status: 401}]) {
    const bodies = script([step, step, step]);
    await assert.rejects(new Agent().ask('x'));
    assert.ok(bodies.length <= 2);
  }
});

test('stopping during a wait ends at once', async () => {
  const busy = {status: 503, headers: {'retry-after': '30'}};
  script([busy, busy]);
  const agent = new Agent({onTool: () => agent.abort()});
  const started = Date.now();
  assert.equal((await agent.ask('x')).stopped, true);
  assert.ok(Date.now() - started < 2000);
});

test('one task stays with the fallback model that answered it', async () => {
  const bodies = script([{status: 503}, {content: null, reasoning: 'mine', tool_calls: [list]}, {content: 'ok'}]);
  await new Agent().ask('x');
  assert.deepEqual(bodies.map(body => body.model), ['thinker', 'spare', 'spare']);
});

test('a reply cut short by the length limit says so, without changing the text', async () => {
  script([{content: 'half of', finish: 'length'}]);
  const agent = new Agent();
  const result = await agent.ask('x');
  assert.equal(result.reply, 'half of');
  assert.match(result.notice, /cut short/);
  assert.equal(agent.messages.at(-1).content, 'half of');
});

test('broken arguments stay out of history and name the length limit', async () => {
  const broken = value => ({...list, function: {name: 'read_file', arguments: value}});
  const bodies = script([{content: null, tool_calls: [broken('{"path": "a')], finish: 'length'}, {content: null, tool_calls: [broken('null')]}, {content: 'ok'}]);
  await new Agent().ask('x');
  const calls = bodies[2].messages.filter(message => message.tool_calls);
  assert.deepEqual(calls.map(message => message.tool_calls[0].function.arguments), ['{}', '{}']);
  const results = bodies[2].messages.filter(message => message.role === 'tool').map(message => message.content);
  assert.match(results[0], /length limit/);
  assert.match(results[1], /not a JSON object/);
});

test('the same call three times in a row stops the task', async () => {
  const again = {content: null, tool_calls: [list]};
  const bodies = script(Array(10).fill(again));
  const result = await new Agent().ask('x');
  assert.equal(bodies.length, 3);
  assert.match(result.reply, /same call 3 times/);
});

test('history grows with JOEBOT_INPUT_TOKENS', async () => {
  script([{content: 'ok'}]);
  const agent = new Agent();
  for (let i = 0; i < 30; i++) {
    agent.messages.push({role: 'user', content: 'q'.repeat(8000)}, {role: 'assistant', content: 'a'});
  }
  await agent.ask('hi');
  assert.equal(agent.messages.length, 62);
});
