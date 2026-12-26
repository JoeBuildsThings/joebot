import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {call, calls, openTerminal, reply, startModel} from './helpers.js';

const script = path.resolve('test/mcpserver.js');
const home = process.cwd();
const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'joebot_mcpapp_')));
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'joebot_mcpapp_data_'));
let steps = [];
const model = await startModel([body => (steps.length ? steps.shift()(body) : reply('ok'))]);
Object.assign(process.env, model.env, {JOEBOT_DATA_DIR: data, SERVER_TOKEN: 'given_token'});
process.chdir(folder);
fs.writeFileSync(path.join(folder, '.mcp.json'), JSON.stringify({
  mcpServers: {calc: {command: process.execPath, args: [script, 'new'], env: {SERVER_TOKEN: '${SERVER_TOKEN}', NODE_OPTIONS: '--no-warnings'}}}
}));
fs.writeFileSync(path.join(data, 'mcp.json'), JSON.stringify({mcpServers: {broken: {command: 'no_such_program_here'}}}));
const {closeServers} = await import('../server/mcp/index.js');

test.after(async () => {
  await closeServers();
  await model.close();
  process.chdir(home);
  fs.rmSync(folder, {recursive: true, force: true});
  fs.rmSync(data, {recursive: true, force: true});
});

test('a project\'s server is announced, shown in full before it starts, and its tools ask by name', async () => {
  const terminal = await openTerminal(null, {columns: 120, rows: 60});
  await terminal.until(/names an MCP server that has not run: calc/);
  await terminal.until(/broken[\s\S]*no_such_program_here/);

  await terminal.say('/mcp start calc');
  const card = await terminal.until('Start this MCP server?');
  assert.match(card.replace(/\s*│\s*/g, ''), new RegExp(path.basename(script)));
  assert.match(card, /SERVER_TOKEN=\$\{SERVER_TOKEN\}/);
  assert.match(card, /NODE_OPTIONS=--no-warnings/);
  assert.doesNotMatch(card, /given_token/);
  assert.match(card, /whenever I work in this folder/);
  await terminal.press('n');
  await terminal.until('calc was not started');

  await terminal.say('/mcp start calc');
  await terminal.until('Start this MCP server?');
  await terminal.press('y');
  await terminal.until(/calc is on, with 10 tools/);

  steps = [() => calls(call('mcp__calc__add', {a: 20, b: 22})), () => reply('It is 42.')];
  await terminal.say('add 20 and 22');
  const ask = await terminal.until('Let calc run add?');
  assert.match(ask, /"a": 20/);
  assert.match(ask, /add of calc for the rest of this session/);
  await terminal.press('y');
  await terminal.until('It is 42.');
  await terminal.until(/calc\s+add\s+42/);

  await terminal.say('/mcp');
  const list = await terminal.until(/calc +on, 10 tools, about [\d.]+k? tokens a message/);
  assert.match(list, /broken +did not start/);
  await terminal.say('/mcp stop calc');
  await terminal.until('calc is off');
  terminal.close();
});

test('/mcp explains itself when there is nothing to show', async () => {
  const {mcpCommand} = await import('../cli/mcp.js');
  await closeServers();
  fs.rmSync(path.join(folder, '.mcp.json'));
  fs.rmSync(path.join(data, 'mcp.json'));
  assert.match(await mcpCommand('', {}), /No MCP servers yet[\s\S]*mcp\.json/);
  assert.match(await mcpCommand('start nope', {}), /no MCP server called nope/);
  assert.match(await mcpCommand('dance', {}), /\/mcp start/);
});
