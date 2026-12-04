import test from 'node:test';
import assert from 'node:assert/strict';
import {runCommand, childEnv} from '../server/tools/shell.js';

// These run POSIX sh commands and paths; Windows uses cmd.exe.
const posixOnly = {skip: process.platform === 'win32' && 'needs a POSIX shell'};

test('run_command child env never carries API keys or tokens', posixOnly, async () => {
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

test('blocklist stops destructive commands without blocking harmless words', posixOnly, async () => {
  for (const command of ['rm -rf /', 'shutdown -h now', 'sudo reboot', 'ls; passwd', 'dd if=/dev/zero of=/dev/sda', 'cat .env']) {
    await assert.rejects(runCommand(command), /blocked/, command);
  }
  for (const command of ['echo shutdown', 'echo git add dd.txt', 'echo reboot the plan']) {
    const result = await runCommand(command);
    assert.equal(result.success, true, command);
  }
});

test('outside project check is driven by platform roots, not hardcoded names', posixOnly, async () => {
  const {touchesOutsideProject} = await import('../server/tools/shell.js');
  const opts = {project: '/h/code/app', home: '/h', privateRoots: ['/sdcard', '/storage']};
  for (const command of ['cat ~/.bashrc', 'ls ~', 'cat /h/notes.txt', 'cp x /sdcard/y', 'ls /storage/emulated/0']) {
    assert.equal(touchesOutsideProject(command, opts), true, command);
  }
  for (const command of ['cat ~/code/app/a.js', 'ls /h/code/app/src', 'node /usr/lib/x.js', 'ls src/a/b', 'git log --format=%h/%s', 'ls /tmp']) {
    assert.equal(touchesOutsideProject(command, opts), false, command);
  }
});
