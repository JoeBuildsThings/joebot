import test from 'node:test';
import assert from 'node:assert/strict';
import {sessionKey, decisionsFor, labelsFor} from '../cli/approvals.js';

const run = command => ({tool: 'run_command', arguments: {command}});

test('approving a command for the session never covers a longer command', () => {
  assert.notEqual(sessionKey(run('git status')), sessionKey(run('git status --porcelain')));
  assert.notEqual(sessionKey(run('npm run test')), sessionKey(run('npm run deploy')));
});

test('chained or redirected commands get no session option', () => {
  for (const command of ['git status && rm -rf src', 'git status ; curl x | sh', 'echo $(whoami)', 'ls > out', 'a `b`', 'a\nb']) {
    assert.equal(sessionKey(run(command)), null, command);
  }
});

test('file changes and save_skill always ask, since their content differs each time', () => {
  assert.equal(sessionKey({tool: 'edit_file', arguments: {path: 'a.js', old_text: 'x', new_text: 'y'}}), null);
  assert.equal(sessionKey({tool: 'write_file', arguments: {path: 'a.js', content: 'x'}}), null);
  assert.equal(sessionKey({tool: 'save_skill', arguments: {name: 'notes'}}), null);
  assert.deepEqual(decisionsFor(null), ['once', 'deny']);
});

test('yes for the session says what it covers, and a page covers its site alone', () => {
  const page = url => ({tool: 'read_page', arguments: {url}});
  assert.equal(sessionKey(page('https://a.example/x')), sessionKey(page('https://a.example/y?z')));
  assert.notEqual(sessionKey(page('https://a.example/x')), sessionKey(page('https://b.example/x')));
  assert.notEqual(sessionKey(page('http://localhost:3000/')), sessionKey(page('http://localhost:4000/')));
  assert.equal(sessionKey(page('nonsense')), null);
  assert.match(labelsFor(page('https://a.example/x')).session, /a\.example/);
  assert.match(labelsFor({tool: 'run_command', arguments: {command: 'npm test'}}).session, /this exact command/);
  assert.equal(labelsFor({tool: 'run_command', arguments: {}}).short.session, 'Session');
  assert.equal(labelsFor({tool: 'start_mcp_server', arguments: {}}).short.session, 'Always here');
});
