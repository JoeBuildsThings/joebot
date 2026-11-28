import test from 'node:test';
import assert from 'node:assert/strict';
import {runCommand, childEnv} from '../server/tools/shell.js';

test('run_command child env never carries API keys or tokens', async () => {
  process.env.GROQ_API_KEY = 'test_only_value';
  process.env.PUTER_AUTH_TOKEN = 'test_only_value';
  process.env.SOME_SECRET = 'test_only_value';
  const result = await runCommand('env');
  assert.equal(result.success, true);
  assert.ok(!result.stdout.includes('test_only_value'));
  assert.ok(result.stdout.includes('PATH='));
});

test('childEnv keeps ordinary variables and the ssh agent socket', () => {
  const env = childEnv({PATH: '/bin', HOME: '/h', SSH_AUTH_SOCK: '/tmp/s', GITHUB_TOKEN: 'x', TAVILY_API_KEY: 'x', DB_PASSWORD: 'x'});
  assert.deepEqual(Object.keys(env).sort(), ['HOME', 'PATH', 'SSH_AUTH_SOCK']);
});
