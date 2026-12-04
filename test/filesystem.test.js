import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {readFile, writeFile} from '../server/tools/filesystem.js';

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
  fs.writeFileSync(path.join(here, 'long.txt'), Array.from({length: 400}, (_, i) => `line ${i + 1}`).join('\n'));
  const first = await readFile('test/tmp_fs/long.txt');
  assert.match(first.content, /^\[Lines 1 to 151 of 400\. More lines remain: call read_file with start_line 152/);
  assert.equal(first.complete, false);
  const last = await readFile('test/tmp_fs/long.txt', 300);
  assert.match(last.content, /^\[Lines 300 to 400 of 400, the end of the file\.\]/);
});
