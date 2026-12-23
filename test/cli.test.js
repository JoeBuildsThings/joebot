import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {spawn, spawnSync} from 'node:child_process';
import {needsInstall} from '../scripts/install.mjs';
import {reviewRequest} from '../cli/review.js';

const bin = path.resolve('bin/joebot.js');
const scratch = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'joebot_cli_')));

function joebot(args, {input = '', env = {}, cwd} = {}) {
  return new Promise(resolve => {
    const child = spawn(process.execPath, [bin, ...args], {cwd, env: {...process.env, ...env}});
    let out = '';
    let err = '';
    child.stdout.on('data', chunk => (out += chunk));
    child.stderr.on('data', chunk => (err += chunk));
    child.on('close', code => resolve({code, out, err}));
    child.stdin.end(input);
  });
}

test('needsInstall compares the lockfile with what is installed', () => {
  const dir = scratch();
  const write = (file, packages) => {
    fs.mkdirSync(path.dirname(path.join(dir, file)), {recursive: true});
    fs.writeFileSync(path.join(dir, file), JSON.stringify({packages}));
  };
  const lock = {'': {}, 'node_modules/a': {version: '1.0.0'}, 'node_modules/b': {version: '1.0.0', optional: true}, 'node_modules/c': {version: '1.0.0', dev: true}};
  write('package-lock.json', lock);
  assert.equal(needsInstall(dir), true);
  write('node_modules/.package-lock.json', {'node_modules/a': {version: '1.0.0'}});
  assert.equal(needsInstall(dir), false);
  write('package-lock.json', {...lock, 'node_modules/a': {version: '1.0.1'}});
  assert.equal(needsInstall(dir), true);
  fs.rmSync(dir, {recursive: true, force: true});
});

test('this checkout is not reported as out of date after an install', () => {
  assert.equal(needsInstall(), false);
});

test('joebot -p answers once, adds piped text, and offers no tool that changes things', async () => {
  const bodies = [];
  const server = http.createServer((request, response) => {
    let body = '';
    request.on('data', chunk => (body += chunk)).on('end', () => {
      bodies.push(JSON.parse(body));
      response.writeHead(200, {'content-type': 'application/json'});
      response.end(JSON.stringify({choices: [{message: {content: 'Fine, sir.'}}]}));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const env = {JOEBOT_BASE_URL: `http://127.0.0.1:${server.address().port}/v1`, JOEBOT_MODEL: 'm', JOEBOT_API_KEY: ''};
  const cwd = scratch();
  const result = await joebot(['-p', 'What is this?'], {input: 'some piped text\n', env, cwd});
  server.close();
  assert.deepEqual(result, {code: 0, out: 'Fine, sir.\n', err: ''});
  assert.equal(bodies[0].messages.at(-1).content, 'What is this?\n\nsome piped text');
  assert.ok(!bodies[0].tools.some(tool => /write|edit|run|save|remember|forget/.test(tool.function.name)));
  fs.rmSync(cwd, {recursive: true, force: true});
});

test('help, version and a wrong option answer without starting', async () => {
  assert.match((await joebot(['--help'])).out, /joebot -p/);
  assert.match((await joebot(['--version'])).out, /^\d+\.\d+\.\d+\n$/);
  const wrong = await joebot(['--nope']);
  assert.equal(wrong.code, 2);
  assert.match(wrong.err, /--nope/);
});

const hasGit = spawnSync('git', ['--version']).status === 0;

test('review sends changes and new file names, and never secrets', {skip: !hasGit && 'needs git'}, async () => {
  const cwd = scratch();
  const git = (...args) => assert.equal(spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], {cwd}).status, 0, args.join(' '));
  await assert.rejects(reviewRequest('', cwd), /not a git repository/);
  git('init', '-q');
  fs.writeFileSync(path.join(cwd, 'a.js'), 'let a = 1;\n');
  fs.writeFileSync(path.join(cwd, '.env'), 'KEY=old\n');
  fs.writeFileSync(path.join(cwd, 'credentials.json'), 'old\n');
  git('add', '-f', '.');
  git('commit', '-qm', 'x');
  assert.equal(await reviewRequest('', cwd), null);
  fs.writeFileSync(path.join(cwd, 'a.js'), 'let a = 2;\n');
  fs.writeFileSync(path.join(cwd, '.env'), 'KEY=topsecret\n');
  fs.writeFileSync(path.join(cwd, '.env.local'), 'KEY=topsecret\n');
  fs.writeFileSync(path.join(cwd, 'credentials.json'), 'topsecret\n');
  fs.writeFileSync(path.join(cwd, 'server.pem'), 'topsecret\n');
  fs.writeFileSync(path.join(cwd, 'fresh.js'), '1\n');
  const request = await reviewRequest('speed', cwd);
  assert.match(request, /\+let a = 2;/);
  assert.match(request, /fresh\.js/);
  assert.match(request, /speed/);
  assert.doesNotMatch(request, /topsecret|\.env|credentials|\.pem/);
  fs.rmSync(cwd, {recursive: true, force: true});
});
