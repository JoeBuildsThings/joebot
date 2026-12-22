#!/usr/bin/env node

import '../server/nodecheck.js';
import '../server/env.js';
import fs from 'fs';
import path from 'path';
import {spawnSync} from 'child_process';
import {pathToFileURL} from 'url';
import {parseArgs} from 'util';
import {ensureInstalled, root} from '../scripts/install.mjs';

const USAGE = `joebot                 Start in the current project folder
joebot -p "question"   Answer once and exit. Reads files, changes nothing
joebot --setup         Choose the model service, key and model
joebot --version       Show the version
joebot --help          Show this help

Text piped in is added to the question:
  git diff | joebot -p "Write a commit message for this"`;

function options() {
  try {
    return parseArgs({
      options: {
        print: {type: 'string', short: 'p'},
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

if (asked.help) {
  console.log(USAGE);
  process.exit(0);
}
if (asked.version) {
  console.log(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version);
  process.exit(0);
}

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
    await oneShot(asked.print);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
} else {
  // One process: load the JSX loader here and run the TUI in place instead of
  // spawning tsx, which spawned node again. Saves about 85 MB.
  try {
    const {register} = await import('tsx/esm/api');
    register();
    // A file URL, not a bare path: Windows rejects drive letter paths in import().
    await import(pathToFileURL(path.join(root, 'cli', 'tui', 'App.jsx')).href);
  } catch (error) {
    console.error(`JOEBOT could not start: ${error.message}\nRun npm ci in the joebot folder, then try again.`);
    process.exit(1);
  }
}
