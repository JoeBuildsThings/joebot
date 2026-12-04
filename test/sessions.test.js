import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const data = fs.mkdtempSync(path.join(os.tmpdir(), 'joebot_data_'));
process.env.JOEBOT_DATA_DIR = data;
const {saveSession, listSessions, loadSession} = await import('../cli/sessions.js');
test.after(() => fs.rmSync(data, {recursive: true, force: true}));

fs.writeFileSync(path.join(data, 'conversations.json'), JSON.stringify({
  abc: {id: 'abc', title: 'Old web chat', createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-02T00:00:00Z', messages: [
    {role: 'user', content: 'hi from the web'}, {role: 'assistant', content: 'hello sir'}
  ]}
}));

test('resume lists CLI sessions and old web chats, newest first', () => {
  saveSession({id: 's1', created: 1, title: 'CLI chat', messages: [], items: [{input: 'x'}]});
  const list = listSessions();
  assert.deepEqual(list.map(item => item.source), ['cli', 'web']);
  assert.equal(list[1].title, 'Old web chat');
});

test('a web chat loads as plain turns under a new CLI id and the file is untouched', () => {
  const before = fs.readFileSync(path.join(data, 'conversations.json'), 'utf8');
  const session = loadSession('web_abc');
  assert.deepEqual(session.messages, [{role: 'user', content: 'hi from the web'}, {role: 'assistant', content: 'hello sir'}]);
  assert.equal(session.items[0].reply, 'hello sir');
  assert.ok(!session.id.startsWith('web_'));
  assert.equal(fs.readFileSync(path.join(data, 'conversations.json'), 'utf8'), before);
});

// Windows reports ENOENT where POSIX reports ENOTDIR for a file used as a folder.
test('a failed save returns the error instead of hiding it', () => {
  fs.writeFileSync(path.join(data, 'blocker'), 'x');
  const problem = saveSession({id: '../blocker/inside', items: []});
  assert.match(String(problem), /ENOTDIR|EEXIST|ENOENT|not a directory/i);
});
