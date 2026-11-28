#!/usr/bin/env node

import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';

// One process: load .env and the JSX loader here, then run the TUI in place
// instead of spawning tsx, which spawned node again. Saves about 85 MB.
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(root, '.env');

if (fs.existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

try {
  const {register} = await import('tsx/esm/api');
  register();
  await import(path.join(root, 'cli', 'tui', 'App.jsx'));
} catch (error) {
  console.error('Failed to start JOEBOT:', error.message);
  process.exit(1);
}
