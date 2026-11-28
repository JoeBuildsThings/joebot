import test from 'node:test';
import assert from 'node:assert/strict';

process.env.GEMINI_API_KEY = 'test';
const gemini = await import('../server/ai/providers/gemini.js');

function capture(reply) {
  const sent = [];
  globalThis.fetch = async (url, options) => {
    assert.ok(!String(url).includes('key='), 'key must not be in the URL');
    assert.equal(options.headers['x-goog-api-key'], 'test');
    sent.push(JSON.parse(options.body));
    return {ok: true, status: 200, json: async () => reply};
  };
  return sent;
}

const history = [
  {role: 'system', content: 'sys'},
  {role: 'user', content: 'list and read'},
  {role: 'assistant', content: null, tool_calls: [
    {id: 'groq1', type: 'function', function: {name: 'list_files', arguments: '{"path":"."}'}},
    {id: 'groq2', type: 'function', function: {name: 'read_file', arguments: '{"path":"a.js"}'}}
  ]},
  {role: 'tool', tool_call_id: 'groq1', name: 'list_files', content: '[{"name":"a.js"}]'},
  {role: 'tool', tool_call_id: 'groq2', name: 'read_file', content: 'not json text'}
];

test('tool history becomes functionCall and functionResponse parts with no null text', async () => {
  const sent = capture({candidates: [{content: {parts: [{text: 'done'}]}}]});
  await gemini.generate({model: 'm', messages: history, tools: []});
  const contents = sent[0].contents;
  assert.ok(!JSON.stringify(contents).includes('null'));
  assert.equal(contents.length, 3);
  assert.equal(contents[1].role, 'model');
  assert.deepEqual(contents[1].parts[0].functionCall, {name: 'list_files', args: {path: '.'}});
  assert.equal(contents[1].parts[0].thoughtSignature, 'skip_thought_signature_validator');
  assert.equal(contents[1].parts[1].thoughtSignature, undefined);
  assert.equal(contents[2].role, 'user');
  assert.equal(contents[2].parts.length, 2);
  assert.deepEqual(contents[2].parts[0].functionResponse, {name: 'list_files', response: {result: [{name: 'a.js'}]}});
  assert.deepEqual(contents[2].parts[1].functionResponse, {name: 'read_file', response: {result: 'not json text'}});
});

test('a signature Gemini returned is sent back on its own call', async () => {
  capture({candidates: [{content: {parts: [{functionCall: {name: 'list_files', args: {}}, thoughtSignature: 'SIG123'}]}}]});
  const first = await gemini.generate({model: 'm', messages: [{role: 'user', content: 'go'}], tools: []});
  const call = first.toolCalls[0];
  const sent = capture({candidates: [{content: {parts: [{text: 'ok'}]}}]});
  await gemini.generate({model: 'm', tools: [], messages: [
    {role: 'user', content: 'go'},
    {role: 'assistant', content: null, tool_calls: [call]},
    {role: 'tool', tool_call_id: call.id, name: 'list_files', content: '[]'}
  ]});
  assert.equal(sent[0].contents[1].parts[0].thoughtSignature, 'SIG123');
});
