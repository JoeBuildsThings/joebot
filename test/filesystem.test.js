import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {readFile, writeFile, READ_RESULT_CHARS} from '../server/tools/filesystem.js';
import {truncateToolResult} from '../server/ai/context.js';

const here = path.join(process.cwd(), 'test', 'tmp_fs');
const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'joebot_outside_'));
// Creating symlinks on Windows needs admin rights or developer mode.
const links = process.platform === 'win32' ? {skip: 'symlinks need privileges on Windows'} : {};

test.before(() => {
  fs.rmSync(here, {recursive: true, force: true});
  fs.mkdirSync(here, {recursive: true});
  if (!links.skip) {
    fs.symlinkSync(path.join(outside, 'planted.txt'), path.join(here, 'dangling'));
    fs.symlinkSync(path.join(outside, 'missing_dir'), path.join(here, 'dangling_dir'));
  }
  fs.writeFileSync(path.join(here, '.env.local'), 'X=1\n');
  fs.writeFileSync(path.join(here, '.env.production'), 'X=1\n');
  fs.writeFileSync(path.join(here, 'notes.env.md'), 'fine\n');
});

test.after(() => {
  fs.rmSync(here, {recursive: true, force: true});
  fs.rmSync(outside, {recursive: true, force: true});
});

test('writing through a dangling symlink is refused and creates nothing outside', links, async () => {
  await assert.rejects(writeFile('test/tmp_fs/dangling', 'x'), /symlink/);
  await assert.rejects(writeFile('test/tmp_fs/dangling_dir/new.txt', 'x'), /symlink/);
  assert.equal(fs.existsSync(path.join(outside, 'planted.txt')), false);
  assert.equal(fs.existsSync(path.join(outside, 'missing_dir')), false);
});

test('normal writes inside the project still work', async () => {
  const result = await writeFile('test/tmp_fs/sub/ok.txt', 'hello');
  assert.equal(result.bytesWritten, 5);
});

test('every dotenv variant is blocked, similar names are not', async () => {
  await assert.rejects(readFile('test/tmp_fs/.env.local'), /blocked/);
  await assert.rejects(readFile('test/tmp_fs/.env.production'), /blocked/);
  const ok = await readFile('test/tmp_fs/notes.env.md');
  assert.match(ok.content, /fine/);
});

test('huge and binary files are refused instead of loaded', async () => {
  fs.writeFileSync(path.join(here, 'big.log'), Buffer.alloc(3 * 1024 * 1024, 97));
  fs.writeFileSync(path.join(here, 'pic.bin'), Buffer.from([1, 2, 0, 3]));
  await assert.rejects(readFile('test/tmp_fs/big.log'), /over the 2 MB text limit/);
  await assert.rejects(readFile('test/tmp_fs/pic.bin'), /binary/);
});

test('read_file says at the top whether more lines remain', async () => {
  fs.writeFileSync(path.join(here, 'long.txt'), Array.from({length: 1000}, (_, i) => `line ${i + 1}`).join('\n'));
  const first = await readFile('test/tmp_fs/long.txt');
  assert.match(first.content, /^\[Lines 1 to 800 of 1000\. More lines remain: call read_file with start_line 801/);
  assert.equal(first.complete, false);
  const last = await readFile('test/tmp_fs/long.txt', 900);
  assert.match(last.content, /^\[Lines 900 to 1000 of 1000, the end of the file\.\]/);
});

// Reads a whole file the way the agent does and returns the line numbers
// that reach the model after the tool result limit is applied.
async function linesSeenByModel(file) {
  const seen = [];
  let start = 1;
  for (let page = 0; page < 100; page++) {
    const result = await readFile(file, start);
    const sent = truncateToolResult(result, READ_RESULT_CHARS);
    assert.deepEqual(JSON.parse(sent), result, 'the tool result limit must not cut the file text');
    seen.push(...[...result.content.matchAll(/^(\d+): /gm)].map(match => Number(match[1])));
    const next = result.content.match(/start_line (\d+)/);
    if (!next) {
      return seen;
    }
    assert.equal(result.complete, false);
    start = Number(next[1]);
  }
  throw new Error('read_file never reached the end of the file');
}

test('read_file never claims lines the model did not receive', async () => {
  const wide = Array.from({length: 700}, (_, i) => `export const setting_${i + 1} = "value ${i + 1}\\t with quotes and a realistic length of code ....";`);
  fs.writeFileSync(path.join(here, 'wide.js'), wide.join('\n'));
  const first = await readFile('test/tmp_fs/wide.js');
  const shown = [...first.content.matchAll(/^(\d+): /gm)].length;
  assert.ok(shown < 700);
  assert.equal(first.complete, false);
  assert.ok(first.content.startsWith(`[Lines 1 to ${shown} of 700. More lines remain: call read_file with start_line ${shown + 1} `));
  assert.deepEqual(await linesSeenByModel('test/tmp_fs/wide.js'), wide.map((_, i) => i + 1));
});

test('a line longer than one read is marked as cut and never counts as complete', async () => {
  fs.writeFileSync(path.join(here, 'min.js'), `short\n${'"x\u{1F600}'.repeat(6000)}\nlast`);
  assert.deepEqual(await linesSeenByModel('test/tmp_fs/min.js'), [1, 2, 3]);
  const cut = await readFile('test/tmp_fs/min.js', 2);
  assert.equal(cut.complete, false);
  assert.match(cut.content, /Line 2 is too long to show in full/);
  assert.match(cut.content, /Do not rewrite this file from this read/);

  fs.writeFileSync(path.join(here, 'one.js'), 'y'.repeat(50000));
  const only = await readFile('test/tmp_fs/one.js');
  assert.equal(only.complete, false);
  assert.match(only.content, /Do not rewrite this file from this read/);
});

test('complete is true only when the whole file was returned', async () => {
  fs.writeFileSync(path.join(here, 'small.txt'), 'a\nb\nc');
  assert.equal((await readFile('test/tmp_fs/small.txt')).complete, true);
  assert.equal((await readFile('test/tmp_fs/small.txt', 2)).complete, false);
});
