import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {call, calls, reply, startModel} from './helpers.js';

const mcpScript = path.resolve('test/mcpserver.js');
const home = process.cwd();
const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'joebot_page_')));
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'joebot_page_data_'));
let script = [];
const model = await startModel([body => (script.length ? script.shift()(body) : reply(`Answer to: ${body.messages.at(-1).content}`))]);
Object.assign(process.env, model.env, {JOEBOT_DATA_DIR: data});
process.chdir(folder);
const {listen} = await import('../server/index.js');
const {loadSession, saveSession} = await import('../cli/sessions.js');
const {url, key, close} = await listen({quietMs: 0});
const base = new URL(url).origin;

test.after(async () => {
  await close();
  await model.close();
  process.chdir(home);
  fs.rmSync(folder, {recursive: true, force: true});
  fs.rmSync(data, {recursive: true, force: true});
});

const steps = (...list) => (script = list.map(step => (typeof step === 'function' ? step : () => step)));
const file = name => path.join(folder, name);
const lastResult = () => JSON.parse(model.bodies.at(-1).messages.findLast(message => message.role === 'tool').content);

async function api(route, {body, method = body ? 'POST' : 'GET', headers = {'x-joebot-key': key}} = {}) {
  const response = await fetch(base + route, {method, headers: {'content-type': 'application/json', ...headers}, body: body && JSON.stringify(body)});
  const text = await response.text();
  return {status: response.status, body: text ? JSON.parse(text) : null};
}

// An open page: keeps the newest view and the text that streamed in.
async function openPage() {
  const controller = new AbortController();
  const response = await fetch(`${base}/api/events`, {headers: {'x-joebot-key': key}, signal: controller.signal});
  assert.equal(response.status, 200);
  const page = {view: null, text: '', notes: [], replies: 0, seen: 0, close: () => controller.abort()};
  (async () => {
    let rest = '';
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      const lines = (rest + chunk).split('\n');
      rest = lines.pop();
      for (const line of lines.filter(Boolean)) {
        const event = JSON.parse(line);
        if (event.type === 'view') {
          page.view = event;
        } else if (event.type === 'text') {
          page.text += event.text;
        } else if (event.type === 'note') {
          page.notes.push(event.text);
        } else if (event.type === 'done') {
          page.replies++;
        }
      }
    }
  })().catch(() => {});
  page.until = async (check, what = check) => {
    for (let waited = 0; waited < 8000; waited += 10) {
      const found = page.view && check(page.view);
      if (found) {
        return found;
      }
      await new Promise(resolve => setTimeout(resolve, 10));
    }
    throw new Error(`Never came: ${what}. The page has ${JSON.stringify(page.view)}`);
  };
  // Waits for one more reply than the last time.
  page.idle = async () => {
    await page.until(view => page.replies > page.seen && !view.live, 'the end of the reply');
    page.seen = page.replies;
  };
  await page.until(() => true);
  return page;
}

const say = (message, chat = null) => api('/api/messages', {body: {message, chat}});

test('nothing answers without the key, for another website, or under another name', async () => {
  for (const headers of [{}, {'x-joebot-key': ''}, {'x-joebot-key': 'x'.repeat(key.length)}, {'x-joebot-key': key + 'x'}]) {
    for (const [route, body] of [['/api/state'], ['/api/chats'], ['/api/events'], ['/api/messages', {message: 'hi'}], ['/api/decision', {id: 'x', decision: 'once'}]]) {
      assert.equal((await api(route, {body, headers})).status, 401, route);
    }
  }
  const from = Origin => api('/api/messages', {body: {message: 'hi'}, headers: {'x-joebot-key': key, Origin}});
  assert.equal((await from('https://example.com')).status, 403);
  assert.equal((await from('null')).status, 403);
  const rebound = await new Promise((resolve, reject) => {
    http.get(`${base}/api/state`, {headers: {Host: 'evil.example', 'x-joebot-key': key}}, response => (response.resume(), resolve(response.statusCode))).on('error', reject);
  });
  assert.equal(rebound, 403);
  assert.equal(model.bodies.length, 0);

  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get('x-frame-options'), 'DENY');
  assert.ok(!(await page.text()).includes(key), 'the page itself does not hold the key');
});

test('a message runs the same agent as the terminal, and the page sees each step, the change and the reply', async () => {
  fs.writeFileSync(file('cart.js'), 'export const total = price => price;\n');
  steps(
    calls(call('read_file', {path: 'cart.js'})),
    calls(call('edit_file', {path: 'cart.js', old_text: 'price => price', new_text: 'price => price * 2'})),
    reply('The total doubles now.')
  );
  const page = await openPage();
  const sent = await say('double the total');
  assert.equal(sent.status, 202);
  const card = await page.until(view => view.live?.card, 'the card');
  assert.equal(card.title, 'Make this change?');
  assert.match(card.about, /cart\.js/);
  assert.equal(card.kind, 'diff');
  assert.deepEqual(card.rows.map(({type, text}) => [type, text]), [['del', 'export const total = price => price;'], ['add', 'export const total = price => price * 2;']]);
  assert.deepEqual(card.choices.map(choice => choice.decision), ['once', 'deny']);
  assert.deepEqual(page.view.live.steps.map(({verb, target, state}) => [verb, target, state]), [['Read', 'cart.js', 'done'], ['Edit', 'cart.js', 'running']]);
  assert.match(fs.readFileSync(file('cart.js'), 'utf8'), /price => price;/, 'nothing changes before the answer');

  assert.equal((await api('/api/decision', {body: {id: card.id, decision: 'once'}})).status, 200);
  await page.idle();
  assert.match(fs.readFileSync(file('cart.js'), 'utf8'), /price \* 2/);
  assert.match(page.text, /The total doubles now\./);

  const {body: chats} = await api('/api/chats');
  assert.equal(chats[0].title, 'double the total');
  const {body: chat} = await api(`/api/chats/${chats[0].number}`);
  assert.equal(chat.items[0].reply, 'The total doubles now.');
  assert.deepEqual(chat.items[0].steps.map(({verb, state}) => [verb, state]), [['Read', 'done'], ['Edit', 'done']]);
  assert.equal(chat.items[0].steps[1].detail, '1 added, 1 removed');
  assert.equal(loadSession(chats[0].number).folder, folder, 'the terminal can open it');

  assert.equal((await say('and now?', chats[0].number)).status, 202);
  await page.idle();
  assert.equal(model.bodies.at(-1).messages.at(-1).content, 'and now?');
  assert.ok(model.bodies.at(-1).messages.some(message => message.content === 'The total doubles now.'));
  page.close();
});

test('a card takes one answer, for its own id, from the choices it gave', async () => {
  fs.writeFileSync(file('a.txt'), 'a');
  steps(calls(call('write_file', {path: 'a.txt', content: 'b'})), calls(call('write_file', {path: 'a.txt', content: 'c'})), reply('ok'));
  const page = await openPage();
  await say('write');
  const first = await page.until(view => view.live?.card);
  assert.equal((await api('/api/decision', {body: {id: 'another', decision: 'once'}})).status, 409);
  assert.equal((await api('/api/decision', {body: {id: first.id, decision: 'session'}})).status, 400, 'writes are never approved for the session');
  assert.equal((await api('/api/decision', {body: {id: first.id, decision: 'yes please'}})).status, 400);
  assert.equal((await api('/api/decision', {body: {id: first.id, decision: 'once'}})).status, 200);
  const second = await page.until(view => view.live?.card && view.live.card.id !== first.id && view.live.card, 'a second card');
  // A second press on the first card must not reach the one that took its place.
  assert.equal((await api('/api/decision', {body: {id: first.id, decision: 'once'}})).status, 409);
  await api('/api/decision', {body: {id: second.id, decision: 'deny'}});
  await page.idle();
  assert.equal(fs.readFileSync(file('a.txt'), 'utf8'), 'b');
  page.close();
});

test('yes for the session holds for that one command', async () => {
  const run = command => calls(call('run_command', {command}));
  steps(run('echo one'), run('echo one'), run('echo two'), reply('ok'));
  const page = await openPage();
  await say('run them');
  const card = await page.until(view => view.live?.card);
  assert.equal(card.kind, 'command');
  assert.deepEqual(card.rows, ['echo one']);
  assert.match(card.choices.find(choice => choice.decision === 'session').label, /this exact command/);
  await api('/api/decision', {body: {id: card.id, decision: 'session'}});
  const next = await page.until(view => view.live?.card && view.live.card.id !== card.id && view.live.card, 'the next card');
  assert.deepEqual(next.rows, ['echo two']);
  assert.equal(page.view.live.steps.filter(step => step.state === 'done').length, 2);
  await api('/api/decision', {body: {id: next.id, decision: 'deny'}});
  await page.idle();
  page.close();
});

test('a question is answered from the page, and an empty answer closes it', async () => {
  const ask = calls(call('ask_user', {question: 'Which one?', options: ['This', 'That']}));
  steps(ask, reply('ok'), ask, reply('ok'));
  const page = await openPage();
  await say('go');
  const question = await page.until(view => view.live?.question);
  assert.deepEqual([question.question, question.options], ['Which one?', ['This', 'That']]);
  assert.equal((await api('/api/answer', {body: {id: 'old', answer: 'This'}})).status, 409);
  assert.equal((await api('/api/answer', {body: {id: question.id, answer: 'Neither, use mine'}})).status, 200);
  await page.idle();
  assert.deepEqual(lastResult(), {answer: 'Neither, use mine'});
  await say('again');
  await api('/api/answer', {body: {id: (await page.until(view => view.live?.question)).id, answer: null}});
  await page.idle();
  assert.equal(lastResult().answer, null);
  page.close();
});

test('one message at a time, and stop ends it with its card', async () => {
  steps(calls(call('write_file', {path: 'never.txt', content: 'x'})));
  const page = await openPage();
  await say('write a file');
  await page.until(view => view.live?.card);
  const second = await say('and another');
  assert.equal(second.status, 409);
  assert.match(second.body.error, /still working/);
  assert.equal((await api('/api/stop', {body: {}})).status, 200);
  await page.idle();
  assert.ok(!fs.existsSync(file('never.txt')));
  const {body: chats} = await api('/api/chats');
  assert.match((await api(`/api/chats/${chats[0].number}`)).body.items[0].reply, /Stopped/);
  page.close();
});

test('a page opened in the middle sees everything as it stands, and closing one stops nothing', async () => {
  steps(calls(call('write_file', {path: 'late.txt', content: 'x'}), call('list_files', {path: '.'})), reply('Done.'));
  const first = await openPage();
  await say('write late.txt');
  await first.until(view => view.live?.card);
  first.close();
  const second = await openPage();
  assert.equal(second.view.live.input, 'write late.txt');
  assert.ok(second.view.live.chat >= 10001, 'it has its number while it works');
  await api('/api/decision', {body: {id: second.view.live.card.id, decision: 'once'}});
  await second.idle();
  assert.ok(fs.existsSync(file('late.txt')));
  second.close();
});

test('a chat of another folder can be read here and not carried on', async () => {
  const {number} = saveSession({created: 1, title: 'Elsewhere', folder: os.tmpdir(), messages: [], items: [{id: '1', input: 'hi', reply: 'hello', events: []}]});
  const {body} = await api(`/api/chats/${number}`);
  assert.equal(body.items[0].reply, 'hello');
  assert.equal(body.here, false);
  const refused = await say('go on', number);
  assert.equal(refused.status, 409);
  assert.match(refused.body.error, new RegExp(`joebot --web --session ${number}`));
});

test('a card says when it replaces a file that is not text, or changes only line ends', async () => {
  fs.writeFileSync(file('logo.png'), Buffer.from([137, 80, 78, 71, 0, 1, 2]));
  fs.writeFileSync(file('ends.txt'), 'a\r\nb\r\n');
  steps(calls(call('write_file', {path: 'logo.png', content: 'text'})), calls(call('write_file', {path: 'ends.txt', content: 'a\nb\n'})), reply('Left alone.'));
  const page = await openPage();
  await say('replace them');
  const picture = await page.until(view => view.live?.card, 'the first card');
  assert.equal(picture.kind, 'text');
  assert.match(picture.warning, /not text/);
  await api('/api/decision', {body: {id: picture.id, decision: 'deny'}});
  const ends = await page.until(view => view.live?.card?.id !== picture.id && view.live?.card, 'the second card');
  assert.match(ends.warning, /line endings/);
  await api('/api/decision', {body: {id: ends.id, decision: 'deny'}});
  await page.idle();
  page.close();
});

test('a press that comes before a card could be read does not approve it', async () => {
  const {createDesk} = await import('../cli/desk.js');
  const desk = createDesk({quietMs: 300});
  const card = async () => {
    for (;;) {
      const {live} = desk.view();
      if (live?.card) {
        return live.card;
      }
      await new Promise(resolve => setTimeout(resolve, 5));
    }
  };
  steps(calls(call('run_command', {command: 'node -e "0"'})), calls(call('run_command', {command: 'node -e "1"'})), reply('Done.'));
  desk.send('go');
  const first = await card();
  for (const decision of ['once', 'session']) {
    assert.throws(() => desk.decide(first.id, decision), /only just opened/);
  }
  assert.equal(desk.view().live.card.id, first.id);
  await new Promise(resolve => setTimeout(resolve, 320));
  desk.decide(first.id, 'once');
  const second = await card();
  desk.decide(second.id, 'deny');
  await new Promise(resolve => desk.subscribe(event => event.type === 'done' && resolve()));
  assert.match(lastResult().error, /denied/);
});

test('undo puts back what the last message changed, once', async () => {
  fs.writeFileSync(file('undo.txt'), 'before\n');
  steps(calls(call('write_file', {path: 'undo.txt', content: 'after\n'})), reply('Changed.'));
  const page = await openPage();
  await say('change it');
  await api('/api/decision', {body: {id: (await page.until(view => view.live?.card)).id, decision: 'once'}});
  await page.idle();
  assert.equal(fs.readFileSync(file('undo.txt'), 'utf8'), 'after\n');
  const chat = (await api('/api/chats')).body[0].number;
  assert.deepEqual(page.view.undo.files, ['undo.txt']);
  assert.equal(page.view.undo.chat, chat);

  fs.writeFileSync(file('undo.txt'), 'edited by hand\n');
  const conflict = await api('/api/undo', {body: {}});
  assert.equal(conflict.body.status, 'conflict');
  assert.equal(fs.readFileSync(file('undo.txt'), 'utf8'), 'edited by hand\n');
  assert.equal((await api('/api/undo', {body: {force: true}})).body.status, 'undone');
  assert.equal(fs.readFileSync(file('undo.txt'), 'utf8'), 'before\n');
  await page.until(view => !view.undo, 'the end of the offer');
  await say('go on', chat);
  await page.idle();
  assert.match(model.bodies.at(-1).messages.at(-1).content, /undid your last file changes/);
  page.close();
});

test('a chat can be deleted, and what is not a chat is a 404', async () => {
  const {number} = saveSession({created: 1, title: 'Old', folder, messages: [], items: [{id: '1', input: 'hi', reply: 'hello', events: []}]});
  assert.equal((await api(`/api/chats/${number}`, {method: 'DELETE'})).status, 200);
  for (const odd of [number, 'nope', '..%2F..%2Fpackage', '1']) {
    assert.equal((await api(`/api/chats/${odd}`)).status, 404, odd);
    assert.equal((await api(`/api/chats/${odd}`, {method: 'DELETE'})).status, 404, odd);
  }
  assert.equal((await api('/api/nothing')).status, 404);
  assert.equal((await say('   ')).status, 400);
  assert.equal((await say('x'.repeat(2_000_000))).status, 413);
});

test('servers are listed with what they would run, and start only as shown', async () => {
  const entry = {command: process.execPath, args: [mcpScript, 'new'], env: {TOKEN: '${MY_PAGE_TOKEN:-none}'}};
  fs.writeFileSync(file('.mcp.json'), JSON.stringify({mcpServers: {calc: entry}}));
  const list = async () => (await api('/api/beside')).body.servers.find(server => server.name === 'calc');
  const waiting = await list();
  assert.equal(waiting.state, 'waiting');
  assert.match(waiting.ask.lines[0], /mcpserver\.js/);
  const named = async () => (await api('/api/state')).body.waiting;
  assert.deepEqual(await named(), ['calc'], 'the start screen can say that it waits');
  assert.ok(waiting.ask.lines.includes('TOKEN=${MY_PAGE_TOKEN:-none}'));
  assert.equal((await api('/api/servers/calc/start', {body: {}})).status, 409);
  assert.equal((await api('/api/servers/calc/start', {body: {fingerprint: waiting.ask.fingerprint}})).status, 200);
  assert.equal((await list()).state, 'on');
  assert.equal((await list()).count, 10);
  assert.deepEqual(await named(), []);
  assert.equal((await api('/api/servers/calc/stop', {body: {}})).status, 200);
  assert.equal((await list()).state, 'off');
  assert.equal((await api('/api/servers/nope/start', {body: {}})).status, 409);
});

test('commands in the background are listed and can be stopped', async () => {
  steps(calls(call('run_command', {command: 'node -e "setInterval(() => {}, 1000)"', background: true})), reply('Started.'));
  const page = await openPage();
  await say('start it');
  const card = await page.until(view => view.live?.card);
  assert.match(card.title, /in the background/);
  await api('/api/decision', {body: {id: card.id, decision: 'once'}});
  await page.idle();
  assert.equal(page.view.running, 1);
  const [command] = (await api('/api/beside')).body.commands;
  assert.match(command.command, /setInterval/);
  assert.equal((await api(`/api/commands/${command.id}/stop`, {body: {}})).status, 200);
  await page.until(view => view.running === 0, 'no command running');
  page.close();
});

test('an answer that cannot be saved is still shown, and a message that cannot be saved is not sent', async () => {
  const page = await openPage();
  let blocked;
  steps(() => {
    // The disk fills while the model answers.
    blocked = path.join(data, 'sessions', `${page.view.live.chat}.json.${process.pid}.tmp`);
    fs.mkdirSync(blocked);
    return reply('Worth keeping.');
  });
  await say('hello');
  await page.idle();
  const {number} = (await api('/api/chats')).body[0];
  const items = async () => (await api(`/api/chats/${number}`)).body.items.map(item => item.reply);
  assert.deepEqual(await items(), ['Worth keeping.']);
  assert.match(page.notes.at(-1), /could not be saved/);

  const before = model.bodies.length;
  const refused = await say('and more', number);
  assert.equal(refused.status, 507);
  assert.match(refused.body.error, /could not be saved, so your message was not sent: .+/);
  assert.equal(page.view.live, null);
  assert.equal(model.bodies.length, before);

  fs.rmdirSync(blocked);
  assert.equal((await say('and more', number)).status, 202);
  await page.idle();
  assert.equal((await items()).at(-1), 'Answer to: and more');
  page.close();
});

test('the page can show and forget memory, for this project and for all of them', async () => {
  const {addMemory} = await import('../server/ai/memory.js');
  addMemory('Likes short answers', 'everywhere');
  addMemory('Prices are in kobo', 'project');
  const lists = async () => Object.fromEntries((await api('/api/memory')).body.lists.map(({scope, facts}) => [scope, facts]));
  assert.deepEqual(await lists(), {everywhere: ['Likes short answers'], project: ['Prices are in kobo']});
  assert.equal((await api('/api/memory/forget', {body: {scope: 'project', fact: 'Prices are in kobo'}})).status, 200);
  assert.deepEqual((await lists()).project, []);
  assert.equal((await api('/api/memory/forget', {body: {scope: 'project', fact: 'Prices are in kobo'}})).status, 404);
  assert.equal((await api('/api/memory/forget', {body: {scope: 'everywhere'}})).status, 200);
  assert.deepEqual((await lists()).everywhere, []);

  const {listTitle} = await import('../cli/memory.js');
  const {homeDir} = await import('../server/platform.js');
  assert.equal(listTitle({title: 'anything', folder: path.join(homeDir, 'shop')}), `Only in ${path.join('~', 'shop')}`);
  assert.equal(listTitle({title: 'anything', folder: `${homeDir}2`}), `Only in ${homeDir}2`, 'a folder next to the home folder keeps its whole name');
});

test('/review works as in the terminal, and the other commands say where they work', {skip: spawnSync('git', ['--version']).status !== 0 && 'needs git'}, async () => {
  const page = await openPage();
  const lastReply = async () => (await api(`/api/chats/${(await api('/api/chats')).body[0].number}`)).body.items.at(-1);
  const git = (...args) => assert.equal(spawnSync('git', args, {cwd: folder}).status, 0, args.join(' '));
  const before = model.bodies.length;
  await say('/review');
  await page.idle();
  assert.match((await lastReply()).reply, /not a git repository/);
  try {
    git('init', '-q');
    git('add', '-A');
    fs.writeFileSync(file('price.js'), 'export const price = 1;\n');
    git('add', 'price.js');
    assert.equal(model.bodies.length, before);
    await say('/review the prices');
    await page.idle();
    const {messages, tools} = model.bodies.at(-1);
    assert.match(messages.at(-1).content, /^Review my uncommitted changes[\s\S]*Pay most attention to: the prices[\s\S]*\+export const price = 1;/);
    assert.ok(tools.some(tool => tool.function.name === 'read_file') && !tools.some(tool => tool.function.name === 'edit_file'), 'a review only looks');
    assert.equal((await lastReply()).input, '/review the prices');
  } finally {
    fs.rmSync(file('.git'), {recursive: true, force: true});
  }

  const asked = model.bodies.length;
  for (const command of ['/plan add a dark mode', '/undo', '/MCP']) {
    const refused = await say(command);
    assert.equal(refused.status, 400, command);
    assert.match(refused.body.error, /works in the terminal/);
  }
  assert.equal(model.bodies.length, asked);
  assert.equal((await say('/login shows a blank page')).status, 202, 'an address of a site is not a command');
  await page.idle();
  page.close();
});

test('state names the folder, the model and the version', async () => {
  const {body} = await api('/api/state');
  assert.equal(body.model, 'test_model');
  assert.equal(body.version, JSON.parse(fs.readFileSync(path.join(home, 'package.json'), 'utf8')).version);
  assert.ok(body.folder.endsWith(path.basename(folder)));
});
