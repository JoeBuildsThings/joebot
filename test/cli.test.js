import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import {spawn, spawnSync} from 'node:child_process';
import {needsInstall} from '../scripts/install.mjs';
import {reviewRequest} from '../cli/review.js';
import {reply, startModel} from './helpers.js';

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

test('a chat is opened by its number from any folder, and carries on in its own', async () => {
  const [data, shop, other] = [scratch(), scratch(), scratch()];
  const model = await startModel([body => reply(`I got ${body.messages.length} messages.`)]);
  const env = {...model.env, JOEBOT_DATA_DIR: data};
  fs.mkdirSync(path.join(data, 'sessions'));
  const store = (number, session) => fs.writeFileSync(path.join(data, 'sessions', `${number}.json`), JSON.stringify({created: 1, updated: 1, items: [{input: 'x'}], messages: [], ...session}));
  store(10012, {title: 'Fix the shop', folder: shop, messages: [{role: 'user', content: 'The shop is broken'}, {role: 'assistant', content: 'Fixed.'}]});
  store(10013, {title: 'Lost folder', folder: path.join(shop, 'gone')});

  const list = await joebot(['--sessions'], {env, cwd: other});
  assert.equal(list.code, 0);
  assert.match(list.out, /10012\s+Fix the shop/);
  assert.match(list.out, /joebot --session/);

  const opened = await joebot(['--session', '10012', '-p', 'Is it?'], {env, cwd: other});
  assert.equal(opened.code, 0, opened.err);
  const [body] = model.bodies;
  assert.match(body.messages[0].content, new RegExp(`Project folder: ${shop.replace(/[\\.*+?^$()[\]{}|]/g, '\\$&')}`));
  assert.deepEqual(body.messages.slice(-3).map(message => message.content), ['The shop is broken', 'Fixed.', 'Is it?']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(data, 'sessions', '10012.json'), 'utf8')).items.length, 2);

  const last = await joebot(['--continue', '-p', 'And now?'], {env, cwd: shop});
  assert.equal(last.code, 0, last.err);
  assert.equal(model.bodies[1].messages.at(-2).role, 'assistant');

  for (const [args, code, message] of [
    [['--session', '19000'], 1, /There is no chat 19000/],
    [['--session', 'abc'], 2, /abc is not a chat number/],
    [['--session', '../x'], 2, /not a chat number/],
    [['--session', '10013'], 1, /not there any more[\s\S]*\/resume 10013/]
  ]) {
    const result = await joebot(args, {env, cwd: other});
    assert.equal(result.code, code, args.join(' '));
    assert.match(result.err, message);
  }
  const none = await joebot(['--continue'], {env, cwd: other});
  assert.equal(none.code, 1);
  assert.match(none.err, /No saved chat in this folder/);
  await model.close();
  for (const folder of [data, shop, other]) {
    fs.rmSync(folder, {recursive: true, force: true});
  }
});

test('Ctrl+C on joebot --web says how to come back to the last chat', {skip: process.platform === 'win32' && 'a signal ends a program at once there'}, async () => {
  const [data, shop] = [scratch(), scratch()];
  const model = await startModel([reply('Done.')]);
  const env = {...process.env, ...model.env, JOEBOT_DATA_DIR: data};
  // Starts joebot --web, does what use says with its page, and presses Ctrl+C.
  async function visit(args, use = () => {}) {
    const child = spawn(process.execPath, [bin, '--web', ...args], {cwd: shop, env});
    let out = '';
    child.stdout.on('data', chunk => (out += chunk));
    const ended = new Promise(resolve => child.on('close', resolve));
    while (!out.includes('Ctrl+C ends it.')) {
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    const {origin, hash} = new URL(out.match(/http:\S+/)[0]);
    const opened = out;
    try {
      await use((route, method, body) => fetch(origin + route, {method, headers: {'content-type': 'application/json', 'x-joebot-key': new URLSearchParams(hash.slice(1)).get('key')}, body: JSON.stringify(body)}));
    } finally {
      child.kill('SIGINT');
    }
    await ended;
    return out.slice(opened.length).trim();
  }
  const say = async api => assert.equal((await api('/api/messages', 'POST', {message: 'hello', chat: null})).status, 202);

  assert.equal(await visit([]), '', 'nothing was said, so there is nothing to resume');
  assert.equal(await visit([], say), 'Resume this session with:\njoebot --web --session 10001');
  assert.match(await visit(['--session', '10001']), /--session 10001/);
  const deleted = await visit(['--session', '10001'], api => api('/api/chats/10001', 'DELETE'));
  assert.equal(deleted, '', 'a deleted chat cannot be resumed');

  await model.close();
  for (const folder of [data, shop]) {
    fs.rmSync(folder, {recursive: true, force: true});
  }
});

test('an answer cannot steer the terminal it is printed on', async () => {
  const [data, cwd] = [scratch(), scratch()];
  const model = await startModel([reply('Read \x1b]52;c;ZXZpbA==\x07this\x1b[2J file.\n\tIndented.')]);
  const result = await joebot(['-p', 'read it'], {env: {...model.env, JOEBOT_DATA_DIR: data}, cwd});
  assert.equal(result.out, 'Read this file.\n\tIndented.\n');
  await model.close();
  fs.rmSync(data, {recursive: true, force: true});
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
