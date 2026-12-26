import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

process.env.OPENROUTER_API_KEY = 'test';
const {editFile, writeFile, planEdit, applyChange, undoLastChange} = await import('../server/tools/filesystem.js');
const {beginTurn} = await import('../server/tools/undo.js');
const {default: Agent} = await import('../cli/agent.js');
const {diffLines} = await import('../cli/diff.js');

const dir = 'test/tmp_changes';
const at = name => path.join(dir, name);
const put = (name, text) => fs.writeFileSync(at(name), text);
const get = name => fs.readFileSync(at(name), 'utf8');

test.beforeEach(() => {
  fs.rmSync(dir, {recursive: true, force: true});
  fs.mkdirSync(dir, {recursive: true});
  beginTurn();
});
test.after(() => fs.rmSync(dir, {recursive: true, force: true}));

// Answers each model request with the next step: a tool call or plain text.
function script(steps) {
  const bodies = [];
  globalThis.fetch = async (url, options) => {
    bodies.push(JSON.parse(options.body));
    const step = steps[bodies.length - 1] ?? 'done';
    const message =
      typeof step === 'string'
        ? {content: step}
        : {content: '', tool_calls: [{id: `c${bodies.length}`, type: 'function', function: {name: step[0], arguments: JSON.stringify(step[1])}}]};
    const payload = {choices: [{message}]};
    return {ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload)};
  };
  return bodies;
}
const edit = (name, old_text, new_text, more) => ['edit_file', {path: at(name), old_text, new_text, ...more}];

test('edit_file changes only the matching text and keeps the rest byte for byte', async () => {
  put('a.js', 'let a = 1;\nlet b = 2;\n\tlet c = 3;  \n');
  await editFile(at('a.js'), 'let b = 2;', "let b = '$& $1';");
  assert.equal(get('a.js'), "let a = 1;\nlet b = '$& $1';\n\tlet c = 3;  \n");
});

test('edit_file refuses text that is missing, empty or ambiguous', async () => {
  put('a.txt', 'x\nx\n');
  await assert.rejects(editFile(at('a.txt'), 'y', 'z'), /not found/);
  await assert.rejects(editFile(at('a.txt'), '', 'z'), /empty/);
  await assert.rejects(editFile(at('a.txt'), 'x', 'z'), /appears 2 times/);
  await assert.rejects(editFile(at('none.txt'), 'x', 'z'), /does not exist/);
  await assert.rejects(editFile('.env', 'x', 'z'), /blocked/);
  assert.equal(get('a.txt'), 'x\nx\n');
  await editFile(at('a.txt'), 'x', 'z', true);
  assert.equal(get('a.txt'), 'z\nz\n');
});

test('Windows line endings survive an edit written with plain newlines', async () => {
  put('win.txt', 'one\r\ntwo\r\nthree\r\n');
  await editFile(at('win.txt'), 'one\ntwo', 'one\n1.5\ntwo');
  assert.equal(get('win.txt'), 'one\r\n1.5\r\ntwo\r\nthree\r\n');
});

test('text in another encoding is refused, not silently damaged', async () => {
  fs.writeFileSync(at('latin.txt'), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]));
  await assert.rejects(editFile(at('latin.txt'), 'caf', 'bar'), /not UTF 8/);
});

test('a file that changed after it was shown for approval is left alone', async () => {
  put('a.txt', 'one\n');
  const plan = await planEdit(at('a.txt'), 'one', 'two');
  put('a.txt', 'one\nmine\n');
  await assert.rejects(applyChange(plan), /changed on disk/);
  assert.equal(get('a.txt'), 'one\nmine\n');
});

test('undo puts back every file of the last message, then goes further back', async () => {
  put('a.txt', 'v1\n');
  await editFile(at('a.txt'), 'v1', 'v2');
  beginTurn();
  await editFile(at('a.txt'), 'v2', 'v3');
  await editFile(at('a.txt'), 'v3', 'v4');
  await writeFile(at('new.txt'), 'hello');
  const first = await undoLastChange();
  assert.equal(first.status, 'undone');
  assert.equal(get('a.txt'), 'v2\n');
  assert.equal(fs.existsSync(at('new.txt')), false);
  await undoLastChange();
  assert.equal(get('a.txt'), 'v1\n');
});

test('undo never throws away later work unless forced', async () => {
  put('a.txt', 'v1\n');
  await editFile(at('a.txt'), 'v1', 'v2');
  put('a.txt', 'v2 and my own work\n');
  assert.deepEqual(await undoLastChange(), {status: 'conflict', files: [at('a.txt')]});
  assert.equal(get('a.txt'), 'v2 and my own work\n');
  assert.equal((await undoLastChange({force: true})).status, 'undone');
  assert.equal(get('a.txt'), 'v1\n');
});

test('the approval card gets the exact change, and a denied one writes nothing', async () => {
  put('a.txt', 'a\nb\nc\n');
  const seen = [];
  script([edit('a.txt', 'b', 'B')]);
  const agent = new Agent({approveTool: async request => { seen.push(request); return false; }});
  await agent.ask('change it');
  assert.equal(get('a.txt'), 'a\nb\nc\n');
  assert.deepEqual(seen[0].change.rows.map(row => [row.type, row.line, row.text]), [['same', 1, 'a'], ['del', 2, 'b'], ['add', 2, 'B'], ['same', 3, 'c']]);
});

test('an edit that cannot work goes back to the model without asking', async () => {
  put('a.txt', 'a\n');
  script([edit('a.txt', 'zzz', 'B'), edit('a.txt', 'a', 'B')]);
  let asked = 0;
  const agent = new Agent({approveTool: async () => { asked++; return true; }});
  await agent.ask('change it');
  assert.equal(asked, 1);
  assert.equal(get('a.txt'), 'B\n');
  assert.match(agent.messages.find(message => message.role === 'tool').content, /not found/);
});

test('plan mode offers only reading tools and refuses the others anyway', async () => {
  put('a.txt', 'a\n');
  const bodies = script([edit('a.txt', 'a', 'B'), ['run_command', {command: 'echo hi'}], ['remember', {fact: 'x'}], '1. Do it']);
  let asked = 0;
  const agent = new Agent({approveTool: async () => { asked++; return true; }});
  agent.planMode = true;
  await agent.ask('plan it');
  const names = bodies[0].tools.map(tool => tool.function.name).sort();
  assert.deepEqual(names, ['explore', 'find_files', 'list_files', 'read_file', 'read_page', 'search_code', 'update_tasks', 'use_skill', 'web_search']);
  assert.match(bodies[0].messages[0].content, /PLAN MODE/);
  assert.equal(asked, 0);
  assert.equal(get('a.txt'), 'a\n');
  assert.equal(agent.messages.filter(message => message.role === 'tool' && /is off/.test(message.content)).length, 3);
  agent.planMode = false;
  const after = script(['ok']);
  await agent.ask('go');
  assert.ok(after[0].tools.some(tool => tool.function.name === 'edit_file'));
  assert.doesNotMatch(after[0].messages[0].content, /PLAN MODE/);
});

test('a note reaches the model once, with the next message', async () => {
  const bodies = script(['ok', 'ok']);
  const agent = new Agent();
  agent.note('The user undid it.');
  await agent.ask('hello');
  await agent.ask('again');
  assert.equal(bodies[0].messages.at(-1).content, '[Note: The user undid it.]\n\nhello');
  assert.equal(bodies[1].messages.at(-1).content, 'again');
});

test('diffs rebuild both versions, whatever changed', () => {
  const pick = () => Array.from({length: Math.floor(Math.random() * 12)}, () => 'abcd'[Math.floor(Math.random() * 4)]);
  for (let i = 0; i < 300; i++) {
    const before = pick();
    const after = pick();
    const {rows, added, removed} = diffLines(before.join('\n'), after.join('\n'));
    assert.equal(added - removed, after.length - before.length);
    for (const row of rows.filter(item => item.type !== 'gap')) {
      assert.equal((row.type === 'del' ? before : after)[row.line - 1], row.text);
    }
  }
  const long = Array.from({length: 100}, (_, i) => `line ${i}`);
  const changed = long.with ? long.with(10, 'x').with(80, 'y') : long.map((line, i) => (i === 10 ? 'x' : i === 80 ? 'y' : line));
  assert.deepEqual(diffLines(long.join('\n'), changed.join('\n')).rows.map(row => row.type).join(' '), 'same same del add same same gap same same del add same same');
  const huge = Array.from({length: 5000}, (_, i) => `a${i}`).join('\n');
  assert.equal(diffLines(huge, huge.replaceAll('a', 'b')).added, 5000);
});
