import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const repo = process.cwd();

function probe(cwd, home) {
  const script = `
    const fsx = await import(${JSON.stringify(path.join(repo, 'server/tools/filesystem.js'))});
    const sh = await import(${JSON.stringify(path.join(repo, 'server/tools/shell.js'))});
    const out = {};
    try { await fsx.listFiles('.'); out.list = 'allowed'; } catch (e) { out.list = e.message; }
    try { await sh.runCommand('pwd'); out.shell = 'allowed'; } catch (e) { out.shell = e.message; }
    console.log(JSON.stringify(out));`;
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', script], {cwd, env: {...process.env, HOME: home, USERPROFILE: home}}).toString());
}

test('starting in the home folder disables file and shell tools with a clear message', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'joebot_home_'));
  const out = probe(home, home);
  assert.match(out.list, /home folder/);
  assert.match(out.shell, /home folder/);
  fs.rmSync(home, {recursive: true, force: true});
});

test('starting in a project folder keeps the tools working', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'joebot_home_'));
  const project = path.join(home, 'proj');
  fs.mkdirSync(project);
  const out = probe(project, home);
  assert.equal(out.list, 'allowed');
  assert.equal(out.shell, 'allowed');
  fs.rmSync(home, {recursive: true, force: true});
});
