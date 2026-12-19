#!/usr/bin/env node

import '../server/nodecheck.js';
import '../server/env.js';
import path from 'path';
import {fileURLToPath, pathToFileURL} from 'url';

// One process: load the JSX loader here and run the TUI in place instead of
// spawning tsx, which spawned node again. Saves about 85 MB.
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

try {
  const {register} = await import('tsx/esm/api');
  register();
  // A file URL, not a bare path: Windows rejects drive letter paths in import().
  await import(pathToFileURL(path.join(root, 'cli', 'tui', 'App.jsx')).href);
} catch (error) {
  console.error(`JOEBOT could not start: ${error.message}\nRun npm ci in the joebot folder, then try again.`);
  process.exit(1);
}
