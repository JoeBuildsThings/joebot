import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {call, calls, openTerminal, reply, startModel} from './helpers.js';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'joebot_app_'));
const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'joebot_elsewhere_'));
// Answers with what was said last, unless a test puts steps in script.
let script = [];
const model = await startModel([body => (script.length ? script.shift()(body) : reply(`Answer to: ${body.messages.at(-1).content}`))]);
const steps = (...list) => (script = list.map(step => (typeof step === 'function' ? step : () => step)));
const lastResult = () => JSON.parse(model.bodies.at(-1).messages.findLast(message => message.role === 'tool').content);
Object.assign(process.env, model.env, {JOEBOT_DATA_DIR: data});
const {loadSession, saveSession} = await import('../cli/sessions.js');

test.after(async () => {
  await model.close();
  fs.rmSync(data, {recursive: true, force: true});
  fs.rmSync(elsewhere, {recursive: true, force: true});
});

const saved = more => saveSession({
  created: 1,
  title: 'Fix the total',
  folder: process.cwd(),
  messages: [{role: 'user', content: 'Fix the total'}, {role: 'assistant', content: 'The total is fixed.'}],
  items: [{id: '1', input: 'Fix the total', reply: 'The total is fixed.', events: []}],
  ...more
}).number;

test('a chat is saved after its first reply, under a number the screen can name', async () => {
  const terminal = await openTerminal();
  assert.equal(terminal.chat.number, undefined);
  await terminal.say('hello there');
  await terminal.until('Answer to: hello there');
  await terminal.until(() => terminal.chat.number);
  const session = loadSession(terminal.chat.number);
  assert.equal(session.title, 'hello there');
  assert.equal(session.folder, process.cwd());
  assert.equal(session.items[0].reply, 'Answer to: hello there');

  await terminal.say('/status');
  await terminal.until(`Chat: ${session.number}`);
  await terminal.say('/new');
  await terminal.until(screen => !screen.includes('hello there'), 'an empty chat');
  await terminal.say('second chat');
  await terminal.until('Answer to: second chat');
  await terminal.until(() => terminal.chat.number && terminal.chat.number !== session.number);
  assert.equal(loadSession(session.number).items.length, 1);
  terminal.close();
});

test('what is typed before the agent has loaded waits for it', async () => {
  const terminal = await openTerminal(null, {early: ['first words', 'enter']});
  await terminal.until('Answer to: first words');
  terminal.close();

  const number = saved();
  const other = await openTerminal(loadSession(number), {early: ['/new', 'enter']});
  await other.until(screen => !screen.includes('The total is fixed.'), 'an empty chat');
  await other.say('fresh start');
  await other.until('Answer to: fresh start');
  assert.equal(model.bodies.at(-1).messages.filter(message => message.role !== 'system').length, 1, 'nothing of the old chat goes along');
  other.close();
});

test('a chat opened by number shows what was said, and the model gets it too', async () => {
  const number = saved();
  const terminal = await openTerminal(loadSession(number));
  assert.match(terminal.screen(), /Fix the total[\s\S]*The total is fixed\.[\s\S]*Last used just now\./);
  assert.ok(!terminal.screen().includes(number), 'the number is for leaving, not for opening');
  await terminal.say('and the tax?');
  await terminal.until('Answer to: and the tax?');
  assert.deepEqual(model.bodies.at(-1).messages.slice(-3).map(message => message.content), ['Fix the total', 'The total is fixed.', 'and the tax?']);
  await terminal.until(() => loadSession(number).items.length === 2);
  assert.equal(terminal.chat.number, number);
  terminal.close();
});

test('/chats lists numbers and /resume opens one, but not in the wrong folder', async () => {
  const here = saved({title: 'Made here'});
  const there = saved({title: 'Made there', folder: elsewhere});
  const gone = saved({title: 'Folder gone', folder: path.join(elsewhere, 'deleted')});
  const terminal = await openTerminal();
  await terminal.say('/chats');
  await terminal.until(new RegExp(`${here}\\s+Made here`));

  await terminal.say(`/resume ${there}`);
  await terminal.until(`joebot --session ${there}`);
  assert.equal(terminal.chat.number, undefined);
  await terminal.say('/resume 99999');
  await terminal.until('There is no chat 99999');
  await terminal.say(`/resume ${gone}`);
  await terminal.until(() => terminal.chat.number === gone);
  assert.equal(terminal.chat.number, gone);
  await terminal.say(`/resume ${here}`);
  await terminal.until(() => terminal.chat.number === here);
  assert.ok(!terminal.screen().includes(here), 'opening a chat does not show its number');
  assert.equal(terminal.chat.number, here);
  terminal.close();
});

test('a chat that is open twice says so instead of overwriting the other window', async () => {
  const number = saved();
  const first = await openTerminal(loadSession(number));
  await saveSession({...loadSession(number), title: 'changed in another window'});
  await first.say('one more thing');
  await first.until('Answer to: one more thing');
  const screen = await first.until(/open in another window[\s\S]*\d{5}/);
  assert.ok(first.chat.number > number, screen);
  assert.equal(loadSession(number).title, 'changed in another window');
  first.close();
});

const question = calls(call('ask_user', {question: 'Which database should I use?', options: ['SQLite', 'Postgres', 'MySQL']}));

test('a question is answered with the arrows, a number, or words of your own', async () => {
  for (const [keys, answer] of [
    [['down', 'enter'], 'Postgres'],
    [['3'], 'MySQL'],
    [['enter'], 'SQLite'],
    [['Mongo, the 3rd one', 'enter'], 'Mongo, the 3rd one']
  ]) {
    steps(question, reply('Understood.'));
    const terminal = await openTerminal();
    await terminal.say('set up the database');
    const screen = await terminal.until('Which database should I use?');
    assert.match(screen, /1 {2}SQLite[\s\S]*2 {2}Postgres[\s\S]*3 {2}MySQL/);
    assert.match(screen, /type your own answer/i);
    await terminal.press(...keys);
    await terminal.until('Understood.');
    assert.deepEqual(lastResult(), {answer});
    await terminal.until(new RegExp(`Ask\\s+Which database[\\s\\S]*${answer}`));
    terminal.close();
  }
});

test('Esc closes a question and lets the model choose', async () => {
  steps(question, reply('I chose SQLite.'));
  const terminal = await openTerminal();
  await terminal.say('go');
  await terminal.until('Which database should I use?');
  await terminal.press('esc');
  await terminal.until('I chose SQLite.');
  assert.equal(lastResult().answer, null);
  terminal.close();
});

test('the checklist is on screen while the work goes on, and is one line afterwards', async () => {
  let release;
  const held = new Promise(resolve => (release = resolve));
  const list = (first, second) => calls(call('update_tasks', {tasks: [{task: 'Read the code', status: first}, {task: 'Fix the total', status: second}]}));
  steps(list('doing', 'waiting'), async () => (await held, list('done', 'doing')), reply('All fixed.'));
  const terminal = await openTerminal();
  await terminal.say('fix it');
  const screen = await terminal.until(text => /Read the code/.test(text) && /Fix the total/.test(text), 'the checklist');
  assert.equal(screen.match(/Read the code/g).length, 1, screen);
  release();
  const after = await terminal.until('All fixed.');
  assert.doesNotMatch(after, /Read the code/);
  assert.match(after, /Tasks\s+2 of 2 done/);
  terminal.close();
});

test('a page card names the site, and yes for the session covers that site only', async () => {
  const page = url => calls(call('read_page', {url}));
  steps(page('http://127.0.0.1:1/a'), page('http://127.0.0.1:1/b'), page('http://127.0.0.1:2/c'), reply('Nothing answered.'));
  const terminal = await openTerminal();
  await terminal.say('look at my server');
  const card = await terminal.until('Open this web page?');
  assert.match(card, /http:\/\/127\.0\.0\.1:1\/a/);
  assert.match(card, /other pages on 127\.0\.0\.1:1/);
  await terminal.press('a');
  await terminal.until('http://127.0.0.1:2/c');
  await terminal.press('n');
  await terminal.until('Nothing answered.');
  terminal.close();
});

test('a word being typed when a card opens does not approve it', async () => {
  let open;
  const held = new Promise(resolve => (open = resolve));
  steps(async () => (await held, calls(call('run_command', {command: 'node -e "0"'}))), question, reply('Done.'));
  const terminal = await openTerminal(null, {quietMs: 400});
  await terminal.say('go');
  await terminal.press('s', 'a');
  open();
  for (let i = 0; i < 40 && !terminal.screen().includes('Run this command?'); i++) {
    await terminal.press('y');
  }
  await terminal.press('y', 'a', '1', 'enter', 'y');
  assert.match(terminal.screen(), /Run this command\?/, 'the card is still open');
  assert.match(terminal.screen(), /say+a1y/, 'what was typed is in the message');
  assert.match(terminal.screen(), /then answer/, 'and it says why nothing happened');

  await new Promise(resolve => setTimeout(resolve, 450));
  await terminal.press('down', 'up', 'enter');
  await terminal.until('Which database should I use?');
  await terminal.press('enter');
  assert.match(terminal.screen(), /Which database should I use\?/, 'a message typed ahead is not sent as an answer');
  await new Promise(resolve => setTimeout(resolve, 450));
  await terminal.press('esc', 'esc');
  await terminal.until('Done.');
  terminal.close();
});

test('Ctrl and a letter are not an answer to a card, and Esc always says no', async () => {
  steps(calls(call('run_command', {command: 'node -e "0"'})), reply('Not run.'));
  const terminal = await openTerminal(null, {quietMs: 100000});
  await terminal.say('go');
  await terminal.until('Run this command?');
  await terminal.press('ctrlA');
  assert.match(terminal.screen(), /Run this command\?/);
  await terminal.press('esc');
  await terminal.until('Not run.');
  assert.match(lastResult().error, /denied/);
  terminal.close();

  steps(calls(call('run_command', {command: 'node -e "0"'})), reply('Not run either.'));
  const calm = await openTerminal();
  await calm.say('go');
  await calm.until('Run this command?');
  await calm.press('ctrlA');
  assert.match(calm.screen(), /Run this command\?/, 'Ctrl+A is not yes for the session');
  await calm.press('n');
  await calm.until('Not run either.');
  calm.close();
});

test('commands in the background are counted, listed, stopped, and announced when they end', async () => {
  const node = code => `node -e "${code}"`;
  steps(
    calls(call('run_command', {command: node('setInterval(() => {}, 1000)'), background: true})),
    calls(call('run_command', {command: node('setTimeout(() => process.exit(4), 4000)'), background: true})),
    reply('Both started.')
  );
  const terminal = await openTerminal();
  await terminal.say('start them');
  await terminal.until('Run this command in the background?');
  await terminal.press('y');
  await terminal.until(text => /setTimeout/.test(text) && /in the background\?/.test(text), 'the second card');
  await terminal.press('y');
  await terminal.until('Both started.');
  await terminal.until('2 running');
  await terminal.until(/ended with exit code 4/);
  await terminal.until('1 running');
  await terminal.say('/running');
  const listed = await terminal.until(/\d+\. node -e "setInterval/);
  const id = listed.match(/(\d+)\. node -e "setInterval/)[1];
  await terminal.say(`/running stop ${id}`);
  await terminal.until(/Stopped/);
  await terminal.until(text => !/\d running/.test(text), 'no command running');
  await terminal.say('what happened?');
  await terminal.until('what happened?');
  await terminal.until(() => /exit code 4/.test(JSON.stringify(model.bodies.at(-1).messages.at(-1))));
  terminal.close();
});

test('/resume alone opens a list to choose from', async () => {
  const older = saved({title: 'Older chat', items: [{id: '1', input: 'Older question', reply: 'Older answer', events: []}]});
  saved({title: 'Newer chat', items: [{id: '1', input: 'Newer question', reply: 'Newer answer', events: []}]});
  const terminal = await openTerminal();
  await terminal.say('/resume');
  await terminal.until(/Newer chat[\s\S]*Older chat/);
  await terminal.press('down', 'enter');
  await terminal.until('Older answer');
  assert.equal(terminal.chat.number, older);
  terminal.close();
});

test('a long task is saved after every step, so a killed terminal loses little', async () => {
  let release;
  const held = new Promise(resolve => (release = resolve));
  steps(calls(call('read_file', {path: 'package.json'})), async () => (await held, reply('Finished.')));
  const terminal = await openTerminal();
  await terminal.say('look into it');
  await terminal.until(/Read\s+package\.json\s+\d+ lines/);
  await terminal.until(() => loadSession(terminal.chat.number)?.items[0].events.length === 1);
  const {number} = terminal.chat;
  const cut = loadSession(number);
  assert.equal(cut.messages.at(-1).role, 'tool', 'the model can go on from here');
  assert.match(cut.items[0].reply, /closed before this was finished/);

  release();
  await terminal.until('Finished.');
  await terminal.until(() => loadSession(number).items[0].reply === 'Finished.');
  assert.equal(terminal.chat.number, number);
  assert.equal(loadSession(number).items.length, 1);
  terminal.close();
});
