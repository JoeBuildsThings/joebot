// The web page of JOEBOT, started with joebot --web. It shows the same agent
// and the same chats as the terminal, so whoever can send requests here can
// run commands on this machine. It therefore listens on this machine only,
// answers no other website, and wants a key that is new with every start and
// is found only in the link the terminal prints.
import './nodecheck.js';
import './env.js';
import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import {fileURLToPath} from 'url';
import express from 'express';

import {createDesk, Refusal} from '../cli/desk.js';
import {listTitle} from '../cli/memory.js';
import {howToResume, loadSession, shortPath} from '../cli/sessions.js';
import {listModels} from './ai/router.js';
import {clearMemories, getMemories, listMemories, removeMemory} from './ai/memory.js';
import {closeServers, listServers, startServers} from './mcp/index.js';
import {projectRoot, projectRootProblem} from './platform.js';

const HOST = '127.0.0.1';
const PORT = 8765;
const PORTS_TO_TRY = 10;
// Phones and proxies close a connection that stays silent.
const HEARTBEAT_MS = 20000;

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const {version} = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

// Only requests addressed to this machine by name are answered. A website
// using DNS rebinding arrives with its own Host header. Browsers also name
// the page a request comes from, and only our own may send one.
function onlyThisPage(request, response, next) {
  const port = request.socket.localPort;
  const own = [`${HOST}:${port}`, `localhost:${port}`];
  if (!own.includes(String(request.headers.host || '').toLowerCase())) {
    response.status(403).json({error: 'Host not allowed'});
  } else if (request.headers.origin && !own.some(host => request.headers.origin === `http://${host}`)) {
    response.status(403).json({error: 'Origin not allowed'});
  } else {
    response.set({'X-Frame-Options': 'DENY', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-cache'});
    next();
  }
}

// Other apps and users of this machine can reach the port too, and they do
// not know the key. It travels in a header, which no form or image can send.
function onlyWithKey(key) {
  const wanted = Buffer.from(key);
  return (request, response, next) => {
    const given = Buffer.from(String(request.headers['x-joebot-key'] || ''));
    if (given.length === wanted.length && crypto.timingSafeEqual(given, wanted)) {
      next();
    } else {
      response.status(401).json({error: 'This page needs the link that joebot --web printed. Open it again from the terminal.'});
    }
  };
}

function createApp(key, desk) {
  const app = express();
  app.disable('x-powered-by');
  app.use(onlyThisPage);
  app.use('/api', onlyWithKey(key), express.json({limit: '1mb'}));
  app.use(express.static(path.join(root, 'public')));

  const text = value => (typeof value === 'string' ? value.trim() : '');
  const done = response => response.json({ok: true});

  app.get('/api/state', (request, response) => {
    const [first] = listModels();
    const waiting = listServers().filter(({state}) => state === 'waiting').map(({name}) => name);
    response.json({version, folder: shortPath(projectRoot), problem: projectRootProblem, waiting, model: first?.model || null, provider: first?.provider || null});
  });

  // One line of JSON for each event, for as long as the page is open.
  app.get('/api/events', (request, response) => {
    response.writeHead(200, {'Content-Type': 'application/x-ndjson'});
    const send = event => response.write(`${JSON.stringify(event)}\n`);
    send({type: 'view', ...desk.view()});
    const forget = desk.subscribe(send);
    const beat = setInterval(() => response.write('\n'), HEARTBEAT_MS);
    response.on('close', () => {
      clearInterval(beat);
      forget();
    });
  });

  app.get('/api/chats', (request, response) => response.json(desk.chats()));
  app.get('/api/chats/:number', (request, response) => response.json(desk.chat(request.params.number)));
  app.delete('/api/chats/:number', (request, response) => {
    desk.remove(request.params.number);
    done(response);
  });

  app.post('/api/messages', (request, response) => {
    const message = text(request.body?.message);
    if (!message) {
      throw new Refusal('There is no message to send.', 400);
    }
    desk.send(message, request.body.chat ?? null);
    response.status(202).json({ok: true});
  });
  app.post('/api/decision', (request, response) => {
    desk.decide(request.body?.id, request.body?.decision);
    done(response);
  });
  app.post('/api/answer', (request, response) => {
    desk.answer(request.body?.id, text(request.body?.answer) || null);
    done(response);
  });
  app.post('/api/stop', (request, response) => {
    desk.stop();
    done(response);
  });
  app.post('/api/undo', async (request, response) => response.json(await desk.undo(request.body?.force === true)));

  app.get('/api/beside', (request, response) => response.json(desk.beside()));
  app.post('/api/servers/:name/start', async (request, response) => {
    await desk.startServer(request.params.name, {fingerprint: text(request.body?.fingerprint) || null, always: request.body?.always === true});
    done(response);
  });
  app.post('/api/servers/:name/stop', async (request, response) => {
    await desk.stopServer(request.params.name);
    done(response);
  });
  app.post('/api/commands/:id/stop', async (request, response) => {
    await desk.stopCommand(request.params.id);
    done(response);
  });
  app.post('/api/revoke', (request, response) => {
    desk.revoke();
    done(response);
  });

  app.get('/api/memory', (request, response) => {
    response.json({lists: listMemories().map(list => ({scope: list.scope, title: listTitle(list), facts: list.facts}))});
  });
  // Forgets one fact, or a whole list when no fact is named.
  app.post('/api/memory/forget', (request, response) => {
    const {scope, fact} = request.body || {};
    if (fact === undefined) {
      clearMemories(scope);
    } else if (!getMemories(scope).includes(fact)) {
      throw new Refusal('That is not remembered any more.', 404);
    } else {
      removeMemory(fact, scope);
    }
    done(response);
  });

  app.use('/api', () => {
    throw new Refusal('Not found', 404);
  });

  app.use((error, request, response, next) => {
    if (response.headersSent) {
      next(error);
    } else if (error instanceof Refusal) {
      response.status(error.status).json({error: error.message});
    } else if (error.status === 413) {
      response.status(413).json({error: 'That message is too long to send. Put the text in a file and ask about the file.'});
    } else if (error.status >= 400 && error.status < 500) {
      response.status(error.status).json({error: 'That request could not be read.'});
    } else {
      console.error('[JOEBOT]', error);
      response.status(500).json({error: 'Something went wrong. The terminal running joebot --web has the details.'});
    }
  });
  return app;
}

// Starts the page and returns {url, key, latest, close}. latest gives the
// number of the chat last worked in. Port 0 takes any free port.
export function listen({port = 0, ...options} = {}) {
  const key = crypto.randomBytes(16).toString('base64url');
  const desk = createDesk(options);
  const server = http.createServer(createApp(key, desk));
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, HOST, () => {
      startServers().catch(error => console.error(`[JOEBOT] MCP servers could not be started: ${error.message}`));
      resolve({
        key,
        latest: desk.latest,
        // The part after # stays in the browser and is never sent anywhere.
        url: `http://${HOST}:${server.address().port}/#key=${key}`,
        async close() {
          server.closeAllConnections();
          await new Promise(resolve => server.close(resolve));
          await closeServers();
        }
      });
    });
  });
}

// What joebot --web does: start on the usual port, or the next free one, and
// say where the page is.
export async function serve(chat = null) {
  let page = null;
  const last = PORT + PORTS_TO_TRY - 1;
  for (let port = PORT; !page && port <= last; port++) {
    page = await listen({port}).catch(error => {
      if (error.code !== 'EADDRINUSE') {
        throw error;
      }
      return null;
    });
  }
  if (!page) {
    console.error(`Ports ${PORT} to ${last} are all in use. End another joebot --web with Ctrl+C, then try again.`);
    process.exit(1);
  }
  console.log(`JOEBOT is working in ${shortPath(projectRoot)}. Open this link in a browser on this machine:\n\n${page.url}${chat ? `&chat=${chat.number}` : ''}\n\nThe link holds the key to this page, so keep it to yourself. Ctrl+C ends it.`);
  if (projectRootProblem) {
    console.log(`\n${projectRootProblem}`);
  }
  const leave = async signal => {
    // With SIGHUP the terminal is gone, so nobody would read it.
    const number = signal === 'SIGHUP' ? null : [page.latest(), chat?.number].find(number => number && loadSession(number));
    if (number) {
      console.log(`\n${howToResume(number, true)}`);
    }
    await Promise.race([page.close(), new Promise(resolve => setTimeout(resolve, 1500))]);
    process.exit(0);
  };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.once(signal, leave);
  }
}
