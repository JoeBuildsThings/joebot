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

test('childEnv drops connection strings, access tokens and values that look like credentials', () => {
  const kept = {
    PATH: '/usr/bin:/bin', HOME: '/h', LANG: 'en_GB.UTF-8', SHELL: '/bin/zsh', npm_config_registry: 'https://registry.npmjs.org/',
    KEYBOARD: 'us', COMPAT_MODE: '1', MONKEY: 'x', HTTPS_PROXY: 'http://127.0.0.1:8080', NODE_ENV: 'test', EDITOR: 'vim',
    GIT_SSH_COMMAND: 'ssh -i ~/task-list', DOCS_URL: 'https://example.com/a:b@c'
  };
  const dropped = {
    DATABASE_URL: 'postgres://h/db', PG_URI: 'postgres://h/db', REDIS_URL: 'redis://h', MONGODB_URI: 'mongodb://h', SENTRY_DSN: 'https://h/1',
    DB_CONNECTION_STRING: 'Server=h', GH_PAT: 'x', PAT: 'x', AZURE_PAT_VALUE: 'x', KEY: 'x', STRIPE_KEY_LIVE: 'x', AWS_ACCESS_KEY_ID: 'x',
    BACKEND: 'https://user:pass@example.com/x', A1: 'sk-abcdefghijklmnopqrstuvwx', A2: 'ghp_abcdefghijklmnopqrstuvwxyz0123456789',
    A3: 'github_pat_11ABCDEFG0abcdefghijkl', A4: 'AKIAABCDEFGHIJKLMNOP', A5: 'xoxb-1234567890-abcdef', A6: 'gho_abcdefghijklmnopqrstuvwxyz0123456789'
  };
  assert.deepEqual(childEnv({...kept, ...dropped}), kept);
});

test('a noisy failing command still reports its real exit code and the end of its output', async () => {
  const script = "process.stdout.write('first' + 'x'.repeat(200000) + 'last', () => process.exit(3))";
  const result = await runCommand(`node -e "${script}"`);
  assert.equal(result.success, false);
  assert.equal(result.exitCode, 3);
  assert.equal(result.truncated, true);
  assert.ok(result.stdout.length < 9000, `kept ${result.stdout.length}`);
  assert.match(result.stdout, /^first/);
  assert.match(result.stdout, /last$/);
  assert.match(result.stdout, /cut \d+ of \d+ chars from the middle/);
});

test('a command killed by a signal is a failure and names the signal', posixOnly, async () => {
  const result = await runCommand('kill -9 $$');
  assert.equal(result.success, false);
  assert.equal(result.signal, 'SIGKILL');
  assert.equal(result.exitCode, 137);
});

test('ordinary commands keep their output and exit code', async () => {
  const good = await runCommand('node -e "console.log(41 + 1)"');
  assert.deepEqual({...good, stdout: good.stdout.trim()}, {stdout: '42', stderr: '', truncated: false, exitCode: 0, success: true});
  const bad = await runCommand('node -e "process.exit(1)"');
  assert.equal(bad.exitCode, 1);
  assert.equal(bad.success, false);
});

test('a command that waits for input gets end of file instead of hanging', async () => {
  const result = await runCommand('node -e "process.stdin.resume().on(\'end\', () => console.log(\'ended\'))"');
  assert.match(result.stdout, /ended/);
});

test('a timeout ends the whole command quickly and names the setting', posixOnly, async () => {
  process.env.JOEBOT_COMMAND_TIMEOUT_MS = '400';
  try {
    const started = Date.now();
    await assert.rejects(runCommand('sleep 25; echo done'), /JOEBOT_COMMAND_TIMEOUT_MS/);
    assert.ok(Date.now() - started < 5000, `took ${Date.now() - started}ms`);
  } finally {
    delete process.env.JOEBOT_COMMAND_TIMEOUT_MS;
  }
});

test('stopping a command kills what it started, and a detached child cannot hang it', posixOnly, async () => {
  const controller = new AbortController();
  const started = Date.now();
  setTimeout(() => controller.abort(), 400);
  let pid = 0;
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'joebot_pid_'));
  const file = path.join(dir, 'pid');
  try {
    await assert.rejects(runCommand(`sleep 25 & echo $! > ${file}; wait`, controller.signal), /stopped by the user/);
    assert.ok(Date.now() - started < 5000, `took ${Date.now() - started}ms`);
    pid = Number(fs.readFileSync(file, 'utf8'));
    await new Promise(resolve => setTimeout(resolve, 200));
    let state = '';
    try {
      state = fs.readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ')[1][0];
    } catch {
      try {
        process.kill(pid, 0);
        state = process.platform === 'linux' ? '' : 'alive';
      } catch {}
    }
    assert.ok(state === '' || state === 'Z', `child ${pid} is still running (${state})`);
  } finally {
    fs.rmSync(dir, {recursive: true, force: true});
  }
});

test('a finished command does not wait for a background child holding its output', posixOnly, async () => {
  const started = Date.now();
  const result = await runCommand('sleep 8 & echo ready');
  assert.equal(result.success, true);
  assert.match(result.stdout, /ready/);
  assert.ok(Date.now() - started < 4000, `took ${Date.now() - started}ms`);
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
