#!/usr/bin/env node

import '../server/nodecheck.js';
import '../server/env.js';
import fs from 'fs';
import path from 'path';
import {spawnSync} from 'child_process';
import {pathToFileURL} from 'url';
import {parseArgs} from 'util';
import {ensureInstalled, root} from '../scripts/install.mjs';

const USAGE = `joebot                   Start in the current project folder
joebot --continue        Carry on with the last chat of this folder
joebot --session 10012   Open a saved chat by its number, in its own folder
joebot --sessions        List saved chats and their numbers
joebot -p "question"     Answer once and exit. Reads files, changes nothing
joebot --web             Use the web page instead of the terminal, also with --session
joebot --setup           Choose the model service, key and model
joebot --version         Show the version
joebot --help            Show this help

Text piped in is added to the question:
  git diff | joebot -p "Write a commit message for this"`;

function options() {
  try {
    return parseArgs({
      options: {
        print: {type: 'string', short: 'p'},
        continue: {type: 'boolean', short: 'c'},
        session: {type: 'string', short: 's'},
        sessions: {type: 'boolean'},
        web: {type: 'boolean', short: 'w'},
        setup: {type: 'boolean'},
        version: {type: 'boolean', short: 'v'},
        help: {type: 'boolean', short: 'h'}
      }
    }).values;
  } catch (error) {
    console.error(`${error.message.split('. ')[0]}.\n\n${USAGE}`);
    process.exit(2);
  }
}

const asked = options();

function stop(message, code = 1) {
  console.error(message);
  process.exit(code);
}

// The chat to carry on with, after entering the folder it works in. This runs
// before anything else of JOEBOT loads, because the folder JOEBOT may touch
// is fixed from then on.
async function chosenChat() {
  const {lastSessionIn, loadSession} = await import('../cli/sessions.js');
  if (asked.session === undefined) {
    return lastSessionIn(process.cwd()) || stop('No saved chat in this folder yet. To see all of them: joebot --sessions');
  }
  if (!/^\d+$/.test(asked.session)) {
    stop(`${asked.session} is not a chat number. To see the numbers: joebot --sessions`, 2);
  }
  const chat = loadSession(asked.session) || stop(`There is no chat ${asked.session}. To see the ones you have: joebot --sessions`);
  try {
    process.chdir(chat.folder || '.');
  } catch {
    stop(`Chat ${chat.number} worked in ${chat.folder}, which is not there any more.\nTo carry on in another folder, go there, start joebot and type /resume ${chat.number}`);
  }
  return chat;
}

async function listChats() {
  const {listSessions, sessionLine} = await import('../cli/sessions.js');
  const list = listSessions();
  console.log(
    list.length
      ? `${list.map(sessionLine).join('\n')}\n\nOpen one with: joebot --session ${list[0].number}`
      : 'No saved chats yet. Each one saves by itself as you go.'
  );
}

async function start(chat) {
  ensureInstalled();

  const {default: endpoint} = await import('../server/config/endpoint.js');
  const canAsk = process.stdin.isTTY && process.stdout.isTTY;

  // Nothing is set up on a first start, so go straight to setup.
  if (asked.setup || (endpoint.problem && canAsk && asked.print === undefined && !fs.existsSync(path.join(root, '.env')))) {
    const result = spawnSync(process.execPath, [path.join(root, 'scripts', 'setup.mjs')], {stdio: 'inherit'});
    process.exit(result.status ?? 1);
  }

  if (asked.print !== undefined) {
    try {
      const {oneShot} = await import('../cli/oneshot.js');
      await oneShot(asked.print, chat);
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  } else {
    try {
      if (asked.web) {
        const {serve} = await import('../server/index.js');
        await serve(chat);
        return;
      }
      // One process: load the JSX loader here and run the TUI in place instead
      // of spawning tsx, which spawned node again. Saves about 85 MB.
      const {register} = await import('tsx/esm/api');
      register();
      // A file URL, not a bare path: Windows rejects drive letter paths in import().
      const {run} = await import(pathToFileURL(path.join(root, 'cli', 'tui', 'App.jsx')).href);
      await run(chat);
    } catch (error) {
      console.error(`JOEBOT could not start: ${error.message}\nRun npm ci in the joebot folder, then try again.`);
      process.exit(1);
    }
  }
}

if (asked.help) {
  console.log(USAGE);
} else if (asked.version) {
  console.log(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version);
} else if (asked.sessions) {
  await listChats();
} else {
  await start(asked.session !== undefined || asked.continue ? await chosenChat() : null);
}
