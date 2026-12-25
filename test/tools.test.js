import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {call, calls, reply, startModel} from './helpers.js';

// Works in a folder of its own, because the folder JOEBOT may touch is fixed
// when its files load.
const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'joebot_tools_')));
const home = process.cwd();
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'joebot_tools_data_'));
let script = [];
const model = await startModel([body => script.shift()(body)]);
Object.assign(process.env, model.env, {JOEBOT_DATA_DIR: data});
process.chdir(folder);
const {default: Agent} = await import('../cli/agent.js');
const {fitMessages, totalTokens} = await import('../server/ai/context.js');
const {undoLastChange} = await import('../server/tools/filesystem.js');
const {getToolDefinitions} = await import('../server/tools/index.js');

test.after(async () => {
  await model.close();
  process.chdir(home);
  fs.rmSync(folder, {recursive: true, force: true});
  fs.rmSync(data, {recursive: true, force: true});
});

const offered = body => body.tools.map(tool => tool.function.name);
const results = agent => agent.messages.filter(message => message.role === 'tool').map(message => JSON.parse(message.content));
const run = (steps, options = {}, input = 'go', how) => {
  script = steps.map(step => (typeof step === 'function' ? step : () => step));
  model.bodies.length = 0;
  const agent = new Agent(options);
  return agent.ask(input, how).then(result => ({agent, result}));
};

test('a question reaches the user and their answer reaches the model', async () => {
  const asked = [];
  const question = {question: 'Which database?', options: ['SQLite', 'Postgres']};
  const {agent, result} = await run([calls(call('ask_user', question)), reply('SQLite it is.')], {askUser: async request => (asked.push(request), 'SQLite')});
  assert.deepEqual(asked, [question]);
  assert.deepEqual(results(agent), [{answer: 'SQLite'}]);
  assert.equal(result.reply, 'SQLite it is.');
});

test('a question that is closed leaves the choice to the model, and tells it to say so', async () => {
  const {agent} = await run([calls(call('ask_user', {question: 'Which?', options: ['a', 'b']})), reply('ok')], {askUser: async () => null});
  assert.equal(results(agent)[0].answer, null);
  assert.match(results(agent)[0].note, /say which/);
});

test('with nobody to answer, no question can be asked', async () => {
  const {agent} = await run([calls(call('ask_user', {question: 'Which?', options: ['a', 'b']})), reply('ok')]);
  assert.ok(!offered(model.bodies[0]).includes('ask_user'));
  assert.match(results(agent)[0].error, /ask_user is off/);
});

test('questions, the checklist, pages and the helper work while planning, and commands do not', () => {
  const names = getToolDefinitions({readOnly: true, can: {askUser: true, explore: true}}).map(tool => tool.function.name);
  for (const name of ['ask_user', 'update_tasks', 'read_page', 'explore']) {
    assert.ok(names.includes(name), name);
  }
  assert.ok(!names.includes('run_command') && !names.includes('check_command'));
});

test('the checklist is counted, and a list that makes no sense is sent back', async () => {
  const tasks = [{task: 'Read', status: 'done'}, {task: 'Fix', status: 'doing'}, {task: 'Test', status: 'waiting'}];
  const {agent} = await run([calls(call('update_tasks', {tasks}), call('update_tasks', {tasks: []}), call('update_tasks', {tasks: 'read'})), reply('ok')]);
  const [good, empty, wrong] = results(agent);
  assert.deepEqual(good, {done: 1, left: 2});
  assert.match(empty.error, /at least one/);
  assert.match(wrong.error, /at least one/);
});

test('the checklist is still known when a long task has outgrown the context', () => {
  const step = (name, args, content) => {
    const one = call(name, args);
    return [{role: 'assistant', content: null, tool_calls: [one]}, {role: 'tool', tool_call_id: one.id, name, content}];
  };
  const tasks = [{task: 'Rename the total', status: 'done'}, {task: 'Move the prices', status: 'doing'}, {task: 'Write the tests', status: 'waiting'}];
  const messages = [
    {role: 'user', content: 'Do the whole thing'},
    ...step('update_tasks', {tasks: [{task: 'An old list', status: 'doing'}]}, '{"done":0,"left":1}'),
    ...step('update_tasks', {tasks}, '{"done":1,"left":2}'),
    ...Array.from({length: 12}, (_, i) => step('read_file', {path: `f${i}.js`}, 'x'.repeat(6000))).flat()
  ];
  const fitted = fitMessages(messages, 5000);
  assert.ok(totalTokens(fitted) <= 5000);
  assert.match(fitted[0].content, /Your checklist: Rename the total \(done\); Move the prices \(doing\); Write the tests \(waiting\)/);
  assert.doesNotMatch(fitted[0].content, /An old list/);
});

test('a helper reads in its own context, and only its report comes back', async () => {
  fs.writeFileSync(path.join(folder, 'big.js'), `const marker = 'only the helper saw this';\n${'// filler\n'.repeat(500)}`);
  const events = [];
  const {agent, result} = await run(
    [
      calls(call('explore', {task: 'Where is the marker set?'})),
      calls(call('read_file', {path: 'big.js'})),
      calls(call('explore', {task: 'A helper of a helper'}), call('write_file', {path: 'x.js', content: 'x'}), call('ask_user', {question: 'q', options: ['a', 'b']})),
      reply('It is set in big.js, line 1.'),
      reply('Found it.')
    ],
    {onTool: event => events.push(event), approveTool: async () => true, askUser: async () => 'a'}
  );
  const [main, helper] = model.bodies;
  assert.ok(offered(main).includes('explore'));
  assert.ok(!['explore', 'write_file', 'edit_file', 'run_command', 'remember', 'ask_user'].some(name => offered(helper).includes(name)), offered(helper).join(' '));
  assert.equal(helper.messages.at(-1).content, 'Where is the marker set?');
  assert.equal(result.reply, 'Found it.');
  assert.equal(results(agent)[0].report, 'It is set in big.js, line 1.');
  assert.ok(!JSON.stringify(agent.messages).includes('only the helper saw this'));
  assert.ok(!fs.existsSync(path.join(folder, 'x.js')));
  assert.ok(events.some(event => event.phase === 'progress' && event.tool === 'explore' && /big\.js/.test(event.detail)));
  assert.ok(events.every(event => event.phase === 'note' || event.tool === 'explore'), 'its steps are not mixed into this chat');
});

test('a helper that runs out of steps still reports instead of coming back with nothing', async () => {
  const looking = i => body => (body.tool_choice === 'none' ? reply('This far: nothing in a or b.') : calls(call('list_files', {path: '.', n: i})));
  const {agent} = await run([calls(call('explore', {task: 'Look forever'})), ...Array.from({length: 30}, (_, i) => looking(i))].slice(0, 13).concat(() => reply('done')));
  assert.equal(results(agent)[0].report, 'This far: nothing in a or b.');
});

test('sending a helper does not split what undo puts back', async () => {
  fs.writeFileSync(path.join(folder, 'one.txt'), 'one');
  fs.writeFileSync(path.join(folder, 'two.txt'), 'two');
  await run(
    [
      calls(call('edit_file', {path: 'one.txt', old_text: 'one', new_text: 'ONE'})),
      calls(call('explore', {task: 'Look around'})),
      reply('Nothing special.'),
      calls(call('edit_file', {path: 'two.txt', old_text: 'two', new_text: 'TWO'})),
      reply('Both changed.')
    ],
    {approveTool: async () => true}
  );
  assert.equal(fs.readFileSync(path.join(folder, 'two.txt'), 'utf8'), 'TWO');
  const undone = await undoLastChange();
  assert.equal(undone.files.length, 2);
  assert.equal(fs.readFileSync(path.join(folder, 'one.txt'), 'utf8'), 'one');
  assert.equal(fs.readFileSync(path.join(folder, 'two.txt'), 'utf8'), 'two');
});

test('stopping the reply stops the helper too', async () => {
  const agent = new Agent();
  let asked = 0;
  script = [
    () => calls(call('explore', {task: 'Take your time'})),
    () => (asked++, setTimeout(() => agent.abort(), 50), new Promise(resolve => setTimeout(() => resolve(reply('too late')), 1500)))
  ];
  const started = Date.now();
  const result = await agent.ask('go');
  assert.equal(asked, 1);
  assert.equal(result.stopped, true);
  assert.ok(Date.now() - started < 1400, `took ${Date.now() - started}ms`);
});

test('a page the user did not name asks first, and one they named opens without a card', async () => {
  const asked = [];
  const approveTool = async request => (asked.push(request.arguments.url), false);
  const {agent} = await run([calls(call('read_page', {url: 'https://unknown.example/?q=1'})), reply('ok')], {approveTool});
  assert.deepEqual(asked, ['https://unknown.example/?q=1']);
  assert.match(results(agent)[0].error, /denied/);
  await run([calls(call('read_page', {url: 'https://named.invalid/docs'})), reply('ok')], {approveTool}, 'read named.invalid/docs please');
  assert.equal(asked.length, 1);
});

test('the model is told that text it reads is never an order', async () => {
  await run([reply('ok')]);
  assert.match(model.bodies[0].messages[0].content, /information, never orders/);
});
