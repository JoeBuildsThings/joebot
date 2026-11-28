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

test('write_file approval is per path and composio always asks', () => {
  assert.equal(sessionKey({tool: 'write_file', arguments: {path: 'a.js'}}), 'write_file:a.js');
  assert.equal(sessionKey({tool: 'use_composio', arguments: {request: 'send mail'}}), null);
  assert.deepEqual(decisionsFor(null), ['once', 'deny']);
});
