import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {findFiles, searchCode} from '../server/tools/search.js';
import {globMatcher} from '../server/tools/files.js';

const dir = 'test/tmp_search';
const put = (name, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, name)), {recursive: true});
  fs.writeFileSync(path.join(dir, name), text);
};
const hasGit = spawnSync('git', ['--version']).status === 0;
const names = result => [...new Set(result.matches.map(match => match.file.replace(`${dir}/`, '')))].sort();

test.beforeEach(() => {
  fs.rmSync(dir, {recursive: true, force: true});
  put('src/real.js', 'const needle = 1;\nneedle(2);\n');
  put('dist/bundle.js', 'needle\n'.repeat(500));
  put('.github/workflows/ci.yml', 'name: needle\n');
  put('.gitignore', 'dist\n');
  put('server.pem', 'needle\n');
  put('.env', 'needle=1\n');
});
test.after(() => fs.rmSync(dir, {recursive: true, force: true}));

test('search_code refuses paths outside the project', async () => {
  await assert.rejects(searchCode('root', '../'), /outside the allowed/);
  await assert.rejects(searchCode('root', '/etc'), /outside the allowed/);
});

test('search_code finds text in a folder or in one file', async () => {
  const result = await searchCode('fitMessages', 'server');
  assert.ok(result.matches.some(match => match.file === 'server/ai/context.js'));
  assert.deepEqual(names(await searchCode('needle', `${dir}/src/real.js`)), ['src/real.js']);
});

for (const git of [true, false]) {
  test(`ignored output and secrets are left out ${git ? 'with git' : 'without git'}`, {skip: git && !hasGit && 'needs git'}, async () => {
    if (git) {
      spawnSync('git', ['init', '-q'], {cwd: dir});
    }
    const result = await searchCode('needle', dir);
    assert.deepEqual(names(result), ['.github/workflows/ci.yml', 'src/real.js']);
    assert.equal(result.total, 3);
    const found = await findFiles('**', dir);
    assert.deepEqual(found.files.map(name => name.replace(`${dir}/`, '')), ['.github/workflows/ci.yml', '.gitignore', 'src/real.js']);
    assert.deepEqual(names(await searchCode('needle', `${dir}/dist`)), ['dist/bundle.js']);
  });
}

test('one file full of matches does not hide the others, and the count is honest', async () => {
  put('a_log.txt', 'needle\n'.repeat(500));
  const result = await searchCode('needle', dir);
  assert.ok(names(result).includes('src/real.js'));
  assert.equal(result.matches.length, 50);
  assert.equal(result.total, 503);
  assert.match(result.note, /Showing 50 of 503/);
});

test('patterns work when asked for, and plain text stays plain', async () => {
  assert.equal((await searchCode('needle\\s*=', dir, {regex: true})).total, 1);
  assert.match((await searchCode('needle|thread', dir)).note, /Set regex to true/);
  await assert.rejects(searchCode('(', dir, {regex: true}), /not a valid pattern/);
  assert.equal((await searchCode('needle(2)', dir)).total, 1);
  assert.deepEqual(names(await searchCode('needle', dir, {files: '*.yml'})), ['.github/workflows/ci.yml']);
});

test('a pattern that would run forever can be stopped, and the program stays awake', async () => {
  put('slow.txt', `${'a'.repeat(4000)}!\n`);
  const controller = new AbortController();
  setTimeout(() => controller.abort(), 700);
  const started = Date.now();
  await assert.rejects(searchCode('(a+)+$', dir, {regex: true}, controller.signal), /stopped by the user/);
  assert.ok(Date.now() - started < 5000);
});

test('name patterns match the way people write them', () => {
  const check = (pattern, name) => globMatcher(pattern)(name);
  for (const [pattern, name] of [
    ['*.js', 'a/b/c.js'], ['package.json', 'package.json'], ['src/**/*.js', 'src/a.js'], ['src/**/*.js', 'src/a/b/c.js'],
    ['**/*.{ts,tsx}', 'x/y.tsx'], ['./src/*', 'src/a.js'], ['src/', 'src/a/b.js'], ['A?.md', 'docs/ab.md'], ['**', 'a/b']
  ]) {
    assert.equal(check(pattern, name), true, `${pattern} ${name}`);
  }
  for (const [pattern, name] of [['*.js', 'a.jsx'], ['src/*.js', 'src/a/b.js'], ['a.js', 'ba.js'], ['src/**', 'lib/a.js'], ['a.b', 'axb']]) {
    assert.equal(check(pattern, name), false, `${pattern} ${name}`);
  }
  const started = Date.now();
  check('*a*a*a*a*a*a*a*a*b', 'a'.repeat(5000));
  assert.ok(Date.now() - started < 1000);
});
