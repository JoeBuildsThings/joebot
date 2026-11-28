import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {instructionsBlock} from '../server/ai/instructions.js';

test('global and project JOEBOT.md are merged, project last', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'joebot_i_'));
  const project = path.join(home, 'proj');
  fs.mkdirSync(path.join(home, '.joebot'), {recursive: true});
  fs.mkdirSync(project);
  fs.writeFileSync(path.join(home, '.joebot', 'JOEBOT.md'), 'Call me boss.');
  fs.writeFileSync(path.join(project, 'JOEBOT.md'), 'Use tabs here.');
  const block = instructionsBlock({home, project});
  assert.match(block, /^CUSTOM INSTRUCTIONS/);
  assert.ok(block.indexOf('Call me boss.') < block.indexOf('Use tabs here.'));
  fs.rmSync(home, {recursive: true, force: true});
});

test('no files means no block, and huge files are capped', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'joebot_i_'));
  assert.equal(instructionsBlock({home, project: home}), '');
  fs.writeFileSync(path.join(home, 'JOEBOT.md'), 'x'.repeat(50000));
  const block = instructionsBlock({home, project: home});
  assert.ok(block.length < 5000);
  assert.match(block, /cut \d+ of 50000 chars/);
  fs.rmSync(home, {recursive: true, force: true});
});
