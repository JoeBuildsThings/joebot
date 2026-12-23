import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {findProject} from '../server/ai/memory.js';

const url = file => JSON.stringify(pathToFileURL(path.resolve(file)).href);
const scratch = () => fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'joebot_mem_')));
const hasGit = spawnSync('git', ['--version']).status === 0;
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {cwd, stdio: 'pipe'});

// Runs code in a fresh Joebot started in cwd, as a real start would.
function inFolder(cwd, home, code) {
  const env = {...process.env, HOME: home, USERPROFILE: home};
  delete env.JOEBOT_DATA_DIR;
  const script = `
    const m = await import(${url('server/ai/memory.js')});
    const {memoryCommand} = await import(${url('cli/memory.js')});
    const {executeTool} = await import(${url('server/tools/index.js')});
    const tool = async (name, args) => { try { return await executeTool(name, args); } catch (error) { return {error: error.message}; } };
    const out = await (async () => { ${code} })();
    console.log(JSON.stringify(out ?? null));`;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], {cwd, env}).toString());
}

function setUp() {
  const home = scratch();
  for (const name of ['shop', 'blog', 'old/shop']) {
    fs.mkdirSync(path.join(home, name), {recursive: true});
  }
  return {home, shop: path.join(home, 'shop'), blog: path.join(home, 'blog'), other: path.join(home, 'old', 'shop'), done: () => fs.rmSync(home, {recursive: true, force: true})};
}

test('a project fact stays in its project, and a fact about the user goes everywhere', () => {
  const {home, shop, blog, other, done} = setUp();
  assert.equal(inFolder(shop, home, "return tool('remember', {fact: 'Prices are in kobo.', scope: 'project'})").scope, 'project');
  inFolder(shop, home, "return tool('remember', {fact: 'Likes short answers.', scope: 'everywhere'})");
  inFolder(blog, home, "return tool('remember', {fact: 'Posts are in Yoruba.', scope: 'project'})");
  const read = folder => inFolder(folder, home, 'return m.memoryBlock()');
  assert.match(read(shop), /Likes short answers[^]*Prices are in kobo/);
  assert.doesNotMatch(read(shop), /Yoruba/);
  assert.match(read(blog), /Likes short answers[^]*Yoruba/);
  assert.doesNotMatch(read(blog), /kobo/);
  assert.doesNotMatch(read(other), /kobo/);
  assert.doesNotMatch(inFolder(shop, home, 'return m.memoryBlock({project: false})'), /kobo/);
  done();
});

test('memory is plain markdown in the home folder, private to its owner, and edits by hand count', () => {
  const {home, shop, done} = setUp();
  inFolder(shop, home, "m.rememberName('Ada')");
  const file = path.join(home, '.joebot', 'memory', 'MEMORY.md');
  assert.equal(fs.readFileSync(file, 'utf8'), '# About you, in every project\n\n* Call the user Ada.\n');
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  }
  fs.appendFileSync(file, '\n## Mine\n\u002d Uses tabs\r\n');
  assert.deepEqual(inFolder(shop, home, "m.addMemory('Lives in Osogbo', 'everywhere'); m.removeMemory('Call the user Ada.'); return m.getMemories()"), ['Uses tabs', 'Lives in Osogbo']);
  assert.match(fs.readFileSync(file, 'utf8'), /## Mine/);
  done();
});

test('a new name replaces the old one', () => {
  const {home, shop, done} = setUp();
  assert.deepEqual(inFolder(shop, home, "m.rememberName('Ada'); m.rememberName('Joe'); return m.getMemories()"), ['Call the user Joe.']);
  done();
});

test('started in the home folder, facts go to the list for everywhere', () => {
  const {home, done} = setUp();
  assert.equal(inFolder(home, home, "return tool('remember', {fact: 'x', scope: 'project'})").scope, 'everywhere');
  assert.ok(!fs.existsSync(path.join(home, '.joebot', 'projects')));
  done();
});

test('keys, essays and repeats are not saved, and forgetting reports the truth', () => {
  const {home, shop, done} = setUp();
  const out = inFolder(shop, home, `return [
    await tool('remember', {fact: 'My key is sk-or-v1-0123456789abcdef0123', scope: 'project'}),
    await tool('remember', {fact: 'x'.repeat(501), scope: 'project'}),
    await tool('remember', {fact: ' ', scope: 'project'}),
    await tool('remember', {fact: 'Uses\\n# pnpm', scope: 'project'}),
    await tool('remember', {fact: 'uses # pnpm.', scope: 'project'}),
    await tool('forget', {fact: 'Uses yarn'}),
    await tool('forget', {fact: 'uses # pnpm'}),
    m.getMemories('project')
  ]`);
  assert.match(out[0].error, /key or a password/);
  assert.match(out[1].error, /too long/);
  assert.match(out[2].error, /nothing to remember/);
  assert.equal(out[3].fact, 'Uses # pnpm');
  assert.equal(out[4].status, 'already_known');
  assert.match(out[5].error, /nothing was removed/);
  assert.equal(out[6].status, 'removed');
  assert.deepEqual(out[7], []);
  done();
});

test('a long list keeps every fact on disk and reads the newest', () => {
  const {home, shop, done} = setUp();
  const out = inFolder(shop, home, `let last;
    for (let i = 1; i <= 60; i++) last = m.addMemory('fact ' + i + ' ' + 'y'.repeat(90), 'project');
    return {last, kept: m.getMemories('project').length, block: m.memoryBlock()}`);
  assert.equal(out.kept, 60);
  assert.match(out.last.warning, /no longer read/);
  assert.match(out.block, /fact 60 /);
  assert.doesNotMatch(out.block, /fact 1 /);
  assert.match(out.block, /older facts are left out/);
  assert.ok(out.block.length < 4600);
  done();
});

test('/memory numbers both lists and forgets the one that was picked', () => {
  const {home, shop, done} = setUp();
  const out = inFolder(shop, home, `m.addMemory('one', 'everywhere'); m.addMemory('two', 'project');
    return [memoryCommand(), memoryCommand('forget 9'), memoryCommand('forget 2'), m.getMemories(), m.getMemories('project'), memoryCommand('wat')]`);
  assert.match(out[0], /1\. one[^]*2\. two/);
  assert.match(out[1], /from 1 to 2/);
  assert.equal(out[2], 'Forgotten: two');
  assert.deepEqual([out[3], out[4]], [['one'], []]);
  assert.match(out[5], /forget 1/);
  done();
});

test('memories from before 1.2.0 move over once, then the old file goes', () => {
  const data = scratch();
  const old = path.join(data, 'profile.json');
  fs.writeFileSync(old, JSON.stringify({memories: ['Likes tea', 'Works\nlate', 'x'.repeat(600)]}));
  const code = `const m = await import(${url('server/ai/memory.js')}); console.log(JSON.stringify(m.getMemories()));`;
  const read = () => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], {env: {...process.env, JOEBOT_DATA_DIR: data}}).toString());
  assert.deepEqual(read(), ['Likes tea', 'Works late', 'x'.repeat(600)]);
  assert.ok(!fs.existsSync(old));
  assert.equal(read().length, 3);
  fs.writeFileSync(old, 'broken');
  assert.equal(read().length, 3);
  assert.ok(fs.existsSync(old));
  fs.rmSync(data, {recursive: true, force: true});
});

test('subfolders and worktrees of one repository share a memory', {skip: !hasGit && 'git is not installed'}, () => {
  const home = scratch();
  const repo = path.join(home, 'repo');
  fs.mkdirSync(path.join(repo, 'src', 'deep'), {recursive: true});
  git(repo, 'init', '-q');
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'x');
  git(repo, 'worktree', 'add', '-q', path.join(home, 'tree'));
  assert.equal(findProject(path.join(repo, 'src', 'deep'), home), repo);
  assert.equal(findProject(path.join(home, 'tree'), home), repo);

  // A downloaded folder that only claims to be a worktree gets its own.
  const fake = path.join(home, 'fake');
  fs.mkdirSync(fake);
  fs.copyFileSync(path.join(home, 'tree', '.git'), path.join(fake, '.git'));
  assert.equal(findProject(fake, home), fake);

  // Dotfiles kept in git do not turn the whole home folder into one project.
  git(home, 'init', '-q');
  fs.mkdirSync(path.join(home, 'plain'));
  assert.equal(findProject(path.join(home, 'plain'), home), path.join(home, 'plain'));
  fs.rmSync(home, {recursive: true, force: true});
});
