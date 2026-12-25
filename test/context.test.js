import test from 'node:test';
import assert from 'node:assert/strict';
import {
  estimateTokens,
  headTail,
  truncateToolResult,
  fitMessages
} from '../server/ai/context.js';

test('headTail keeps both ends and states how much was cut', () => {
  const text = 'A'.repeat(5000) + 'MIDDLE' + 'Z'.repeat(5000);
  const out = headTail(text, 1000);
  assert.ok(out.length <= 1000);
  assert.ok(out.startsWith('AAAA'));
  assert.ok(out.endsWith('ZZZZ'));
  assert.match(out, /cut \d+ of 10006 chars/);
  assert.ok(!out.includes('MIDDLE'));
});

test('headTail leaves short text alone', () => {
  assert.equal(headTail('short', 100), 'short');
});

test('truncateToolResult keeps valid JSON for objects with a huge field', () => {
  const result = {path: 'big.txt', content: 'x'.repeat(50000), totalLines: 900};
  const out = truncateToolResult(result, 4000);
  assert.ok(out.length <= 4000, `got ${out.length}`);
  const parsed = JSON.parse(out);
  assert.equal(parsed.path, 'big.txt');
  assert.equal(parsed.totalLines, 900);
  assert.match(parsed.content, /cut \d+ of 50000 chars/);
});

test('truncateToolResult keeps head and tail items of a huge array', () => {
  const list = Array.from({length: 3000}, (_, i) => ({name: `file${i}.txt`, type: 'file'}));
  const out = truncateToolResult(list, 4000);
  assert.ok(out.length <= 4000, `got ${out.length}`);
  const parsed = JSON.parse(out);
  assert.equal(parsed[0].name, 'file0.txt');
  assert.equal(parsed[parsed.length - 1].name, 'file2999.txt');
  assert.ok(parsed.some(item => typeof item === 'string' && /cut \d+ of 3000 items/.test(item)));
});

test('truncateToolResult passes small results through unchanged', () => {
  assert.equal(truncateToolResult({ok: true}, 4000), '{"ok":true}');
});

function turn(i, toolChars) {
  return [
    {role: 'user', content: `question ${i}`},
    {role: 'assistant', content: null, tool_calls: [{id: `c${i}`, type: 'function', function: {name: 'list_files', arguments: '{}'}}]},
    {role: 'tool', tool_call_id: `c${i}`, name: 'list_files', content: 'y'.repeat(toolChars)},
    {role: 'assistant', content: `answer ${i}`}
  ];
}

test('fitMessages drops oldest whole turns until the budget fits', () => {
  const messages = Array.from({length: 12}, (_, i) => turn(i, 4000)).flat();
  const budget = 3000;
  const fitted = fitMessages(messages, budget);
  assert.ok(estimateTokens(JSON.stringify(fitted)) <= budget);
  assert.equal(fitted[0].role, 'user');
  assert.equal(fitted.at(-1).content, 'answer 11');
  for (const [i, message] of fitted.entries()) {
    if (message.role === 'tool') {
      assert.equal(fitted[i - 1].tool_calls[0].id, message.tool_call_id);
    }
  }
});

test('fitMessages leaves a note listing the trimmed user messages', () => {
  const messages = Array.from({length: 12}, (_, i) => turn(i, 4000)).flat();
  const fitted = fitMessages(messages, 3000);
  assert.match(fitted[0].content, /^\[Context note: \d+ earlier turns were trimmed/);
  assert.match(fitted[0].content, /"question 0"/);
  assert.ok(estimateTokens(JSON.stringify(fitted)) <= 3000);
});

test('fitMessages shrinks tool output inside the current turn when one turn is too big', () => {
  const messages = turn(0, 60000);
  const fitted = fitMessages(messages, 2000);
  assert.ok(estimateTokens(JSON.stringify(fitted)) <= 2000);
  assert.equal(fitted.length, 4);
  assert.match(fitted[2].content, /cut \d+ of 60000 chars/);
});

test('fitMessages cuts old tool output before the newest', () => {
  const messages = [{role: 'user', content: 'go'}];
  for (let i = 0; i < 8; i++) {
    messages.push(...turn(i, 8000).slice(1, 3));
  }
  const fitted = fitMessages(messages, 12000);
  assert.ok(estimateTokens(JSON.stringify(fitted)) <= 12000);
  const sizes = fitted.filter(message => message.role === 'tool').map(message => message.content.length);
  assert.deepEqual(sizes.slice(-3), [8000, 8000, 8000]);
  assert.ok(sizes[0] <= 400);
});

test('fitMessages does not mutate the caller history', () => {
  const messages = turn(0, 60000);
  fitMessages(messages, 2000);
  assert.equal(messages[2].content.length, 60000);
});

test('bug a regression: twelve turns with large listings stay under the Groq budget', () => {
  const messages = Array.from({length: 12}, (_, i) => turn(i, 2000)).flat();
  const fixed = 3600;
  const fitted = fitMessages(messages, 6000 - fixed);
  assert.ok(fixed + estimateTokens(JSON.stringify(fitted)) <= 6000);
});

// One long task: a single request, then many steps that each write a file.
function longTask(steps, chars) {
  const messages = [{role: 'user', content: 'build the site'}];
  for (let i = 0; i < steps; i++) {
    messages.push(
      {
        role: 'assistant',
        content: null,
        tool_calls: [{id: `w${i}`, type: 'function', function: {name: 'write_file', arguments: JSON.stringify({path: `page${i}.html`, content: 'x'.repeat(chars)})}}],
        thinking: {field: 'reasoning', value: `why ${i}`}
      },
      {role: 'tool', tool_call_id: `w${i}`, name: 'write_file', content: '{"bytesWritten":1}'}
    );
  }
  return messages;
}

test('one long task stays inside the budget by leaving out its oldest steps whole', () => {
  const fitted = fitMessages(longTask(12, 18000), 20000);
  assert.ok(estimateTokens(JSON.stringify(fitted)) <= 20000);
  assert.match(fitted[0].content, /^build the site/);
  assert.equal(fitted.at(-1).tool_call_id, 'w11');
  const steps = fitted.slice(1);
  assert.ok(steps.length >= 6);
  for (let i = 0; i < steps.length; i += 2) {
    assert.equal(steps[i].tool_calls[0].id, steps[i + 1].tool_call_id);
    assert.equal(steps[i].thinking.value, `why ${steps[i].tool_calls[0].id.slice(1)}`);
    assert.ok(JSON.parse(steps[i].tool_calls[0].function.arguments).content.length === 18000);
  }
});

test('the model is told which steps were left out and which of them failed', () => {
  const messages = longTask(12, 18000);
  messages[4].content = '{"error":"Tool \\"write_file\\" was denied by the user."}';
  messages[6].content = '{"stdout":"","stderr":"boom","exitCode":1,"success":false}';
  const [task] = fitMessages(messages, 20000);
  assert.match(task.content, /\[Context note: 9 earlier steps of this task were left out to fit/);
  assert.match(task.content, /write_file page0\.html; write_file page1\.html \(failed\); write_file page2\.html \(failed\); write_file page3\.html;/);
  assert.doesNotMatch(task.content, /page9\.html/);
});

test('old steps go before the newest output is cut', () => {
  const messages = longTask(6, 9000);
  messages.push(
    {role: 'assistant', content: null, tool_calls: [{id: 'r', type: 'function', function: {name: 'read_file', arguments: '{"path":"a.js"}'}}]},
    {role: 'tool', tool_call_id: 'r', name: 'read_file', content: 'y'.repeat(8000)}
  );
  const fitted = fitMessages(messages, 10000);
  assert.ok(estimateTokens(JSON.stringify(fitted)) <= 10000);
  assert.equal(fitted.at(-1).content.length, 8000);
});

test('the newest step is kept whatever its size, because the model is waiting for it', () => {
  const fitted = fitMessages(longTask(4, 60000), 5000);
  assert.deepEqual(fitted.map(message => message.role), ['user', 'assistant', 'tool']);
  assert.equal(fitted.at(-1).tool_call_id, 'w3');
});

test('leaving out steps does not change the caller history', () => {
  const messages = longTask(12, 18000);
  const before = JSON.stringify(messages);
  fitMessages(messages, 20000);
  assert.equal(JSON.stringify(messages), before);
});
