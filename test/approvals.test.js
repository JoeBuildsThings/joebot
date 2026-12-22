import test from 'node:test';
import assert from 'node:assert/strict';
import {sessionKey, decisionsFor} from '../cli/approvals.js';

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
