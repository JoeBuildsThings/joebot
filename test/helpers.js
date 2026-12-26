// Shared by tests that drive JOEBOT the way a person does: a pretend model
// service that answers from a script, and a pretend terminal with real keys.
import http from 'node:http';
import {Readable, Writable} from 'node:stream';
import {stripVTControlCharacters} from 'node:util';

// The same symbols on every machine, whatever its own terminal can show.
Object.assign(process.env, {TERM: 'xterm-256color', LC_ALL: 'C.UTF-8', JOEBOT_ASCII: '', NO_COLOR: ''});

export const reply = content => ({choices: [{message: {content}}]});
export const call = (name, args, id = `call_${Math.random().toString(36).slice(2)}`) => ({id, type: 'function', function: {name, arguments: JSON.stringify(args)}});
export const calls = (...list) => ({choices: [{message: {content: null, tool_calls: list}}]});

// Each entry of script is an answer, or a function of the request body that
// returns one. The last entry repeats. Every request is kept in bodies.
export async function startModel(script) {
  const bodies = [];
  const server = http.createServer((request, response) => {
    let text = '';
    request.on('data', chunk => (text += chunk)).on('end', async () => {
      const body = JSON.parse(text);
      const step = script[Math.min(bodies.length, script.length - 1)];
      bodies.push(body);
      const answer = typeof step === 'function' ? await step(body) : step;
      response.writeHead(200, {'content-type': 'application/json'});
      response.end(JSON.stringify(answer));
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const env = {JOEBOT_BASE_URL: `http://127.0.0.1:${server.address().port}/v1`, JOEBOT_MODEL: 'test_model', JOEBOT_API_KEY: ''};
  return {env, bodies, close: () => new Promise(resolve => (server.closeAllConnections(), server.close(resolve)))};
}

const KEYS = {enter: '\r', esc: '\x1b', up: '\x1b[A', down: '\x1b[B', tab: '\t', ctrlC: '\x03', ctrlA: '\x01'};

// quietMs is how long the keys must rest before one answers a card. Tests press
// faster than people, so they turn it off. early is typed with the first
// picture on the screen, when the rest of JOEBOT is still loading.
export async function openTerminal(saved = null, {columns = 90, rows = 40, quietMs = 0, early = []} = {}) {
  let frame = '';
  const stdout = new Writable({
    write(chunk, encoding, done) {
      const text = String(chunk);
      // In debug mode every update is the whole screen in one piece.
      if (stripVTControlCharacters(text).trim()) {
        frame = text;
        for (const keys of early.splice(0)) {
          stdin.push(KEYS[keys] ?? keys);
        }
      }
      done();
    }
  });
  Object.assign(stdout, {isTTY: true, columns, rows});
  const stdin = new Readable({read() {}});
  Object.assign(stdin, {isTTY: true, setRawMode: () => stdin, ref: () => stdin, unref: () => stdin});

  const {draw} = await import('../cli/tui/App.jsx');
  const {app, chat} = draw(saved, {quietMs, stdin, stdout, debug: true, interactive: true, patchConsole: false});
  const screen = () => stripVTControlCharacters(frame);
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

  const terminal = {
    chat,
    screen,
    async until(wanted, what = wanted) {
      for (let waited = 0; waited < 8000; waited += 20) {
        if (typeof wanted === 'function' ? wanted(screen()) : wanted instanceof RegExp ? wanted.test(screen()) : screen().includes(wanted)) {
          return screen();
        }
        await pause(20);
      }
      throw new Error(`The screen never showed ${what}. It shows:\n${screen()}`);
    },
    async press(...names) {
      for (const name of names) {
        stdin.push(KEYS[name] ?? name);
        await pause(30);
      }
    },
    async say(text) {
      await terminal.press(text, 'enter');
    },
    close() {
      app.unmount();
    }
  };
  await terminal.until('Message JOEBOT');
  return terminal;
}
