import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {openTerminal, reply, startModel} from './helpers.js';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'joebot_app_'));
const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), 'joebot_elsewhere_'));
const model = await startModel([body => reply(`Answer to: ${body.messages.at(-1).content}`)]);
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

test('a chat opened by number shows what was said, and the model gets it too', async () => {
  const number = saved();
  const terminal = await openTerminal(loadSession(number));
  assert.match(terminal.screen(), /Fix the total[\s\S]*The total is fixed\.[\s\S]*Chat \d+/);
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
  await terminal.until(`Chat ${gone}`);
  assert.equal(terminal.chat.number, gone);
  await terminal.say(`/resume ${here}`);
  await terminal.until(`Chat ${here}`);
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
