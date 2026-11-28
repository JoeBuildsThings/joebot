#!/usr/bin/env node

import {spawn} from 'child_process';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = path.join(__dirname, '..', 'cli', 'tui', 'App.jsx');
const tsx = path.join(__dirname, '..', 'node_modules', '.bin', 'tsx');
const envFile = path.join(__dirname, '..', '.env');

const child = spawn(
  tsx,
  // Only pass --env-file when .env exists; Node exits on a missing file.
  [...(fs.existsSync(envFile) ? [`--env-file=${envFile}`] : []), app],
  {
    stdio: 'inherit',
    env: {...process.env, NODE_NO_WARNINGS: '1'}
  }
);

child.on('exit', code => {
  process.exit(code ?? 0);
});

child.on('error', error => {
  console.error('Failed to start JOEBOT:', error.message);
  process.exit(1);
});
