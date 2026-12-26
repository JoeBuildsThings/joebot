import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'joebot_data_'));
const folder = path.join(data, 'sessions');
process.env.JOEBOT_DATA_DIR = data;
test.after(() => fs.rmSync(data, {recursive: true, force: true}));

// Chats as the versions before numbers left them.
fs.mkdirSync(folder);
const old = (id, title) => {
  fs.writeFileSync(path.join(folder, `${id}.json`), JSON.stringify({id, created: 1, updated: 5, title, messages: [{role: 'user', content: title}], items: [{input: title}]}));
  fs.utimesSync(path.join(folder, `${id}.json`), 1700000000, 1700000000 + Number(id.slice(-1)));
};
old('20260102_101010_ab2', 'second');
old('20260101_101010_ab1', 'first');
fs.writeFileSync(path.join(folder, '20260103_101010_ab3.json.tmp'), 'half written');
fs.writeFileSync(path.join(data, 'conversations.json'), JSON.stringify({
  abc: {id: 'abc', title: 'From the page', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-04T00:00:00Z', messages: [
    {role: 'user', content: 'hi from the web'}, {role: 'assistant', content: 'hello sir'}
  ]},
  empty: {id: 'empty', title: 'Never answered', updatedAt: '2026-01-05T00:00:00Z', messages: []}
}));

const {saveSession, listSessions, loadSession, deleteSession, lastSessionIn} = await import('../cli/sessions.js');
const chat = (title, more = {}) => ({created: 1, title, folder: '/work/a', messages: [], items: [{input: title}], ...more});

test('chats from before numbers all get one, oldest first, and nothing is lost', () => {
  const list = listSessions();
  assert.deepEqual(list.map(item => [item.number, item.title]), [[10003, 'From the page'], [10002, 'second'], [10001, 'first']]);
  assert.deepEqual(loadSession(10001).messages, [{role: 'user', content: 'first'}]);
  const page = loadSession(10003);
  assert.deepEqual(page.messages, [{role: 'user', content: 'hi from the web'}, {role: 'assistant', content: 'hello sir'}]);
  assert.equal(page.items[0].reply, 'hello sir');
  assert.ok(fs.readdirSync(data).some(name => /conversations.*old/.test(name)), 'the old file is kept');
});

test('a new chat gets the next number and keeps it', () => {
  const first = saveSession(chat('new one'));
  assert.equal(first.number, 10004);
  const again = saveSession(chat('new one', {...first, items: [{input: 'a'}, {input: 'b'}]}));
  assert.equal(again.number, 10004);
  assert.equal(loadSession(10004).items.length, 2);
  assert.equal(listSessions(1)[0].count, 2);
});

test('a number is never given out twice, even after its chat is deleted', () => {
  assert.equal(deleteSession(10004), true);
  assert.equal(deleteSession(10004), false);
  assert.equal(loadSession(10004), null);
  assert.equal(saveSession(chat('after')).number, 10005);
});

test('the last chat of a folder is found, and other folders are left out', () => {
  const here = fs.mkdtempSync(path.join(os.tmpdir(), 'joebot_here_'));
  assert.equal(lastSessionIn(here), null);
  const {number} = saveSession(chat('mine', {folder: here}));
  const elsewhere = saveSession(chat('not mine', {folder: '/work/b'}));
  assert.ok(elsewhere.number > number);
  assert.equal(lastSessionIn(here).number, number);
  fs.rmSync(here, {recursive: true, force: true});
});

test('a chat that changed in another window is saved beside it, not over it', () => {
  const mine = saveSession(chat('shared'));
  const theirs = loadSession(mine.number);
  const later = saveSession({...theirs, items: [...theirs.items, {input: 'from the other window'}]});
  assert.equal(later.number, mine.number);
  const fork = saveSession(chat('shared', {...mine, items: [{input: 'shared'}, {input: 'from this window'}]}));
  assert.notEqual(fork.number, mine.number);
  assert.equal(fork.forked, true);
  assert.equal(loadSession(mine.number).items[1].input, 'from the other window');
  assert.equal(loadSession(fork.number).items[1].input, 'from this window');
});

test('only a real number opens a chat, never a path', () => {
  fs.writeFileSync(path.join(data, 'private.json'), '{"title":"x"}');
  for (const odd of ['../private', '', null, undefined, '1e4', '10001.0', '-1', '99999999', {}]) {
    assert.equal(loadSession(odd), null, String(odd));
    assert.equal(deleteSession(odd), false, String(odd));
  }
  assert.ok(fs.existsSync(path.join(data, 'private.json')));
});

test('terminals that start chats at the same moment never share a number', async () => {
  const sessions = pathToFileURL(path.resolve('cli/sessions.js')).href;
  const code = `const {saveSession} = await import(${JSON.stringify(sessions)});
    for (let i = 0; i < 25; i++) console.log(saveSession({title: 't', items: [{input: String(process.pid)}], messages: []}).number);`;
  const runs = await Promise.all([1, 2, 3, 4].map(() => new Promise(resolve => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', code], {env: process.env});
    let out = '';
    child.stdout.on('data', chunk => (out += chunk));
    child.on('close', () => resolve(out.trim().split('\n').map(Number)));
  })));
  const numbers = runs.flat();
  assert.equal(numbers.length, 100);
  assert.equal(new Set(numbers).size, 100);
});

test('a failed save says why instead of hiding it', () => {
  const blocked = path.join(data, 'blocked');
  fs.renameSync(folder, blocked);
  fs.writeFileSync(folder, 'a file where the folder should be');
  const result = saveSession(chat('lost'));
  assert.match(String(result.problem), /ENOTDIR|EEXIST|ENOENT|not a directory/i);
  fs.rmSync(folder);
  fs.renameSync(blocked, folder);
});
