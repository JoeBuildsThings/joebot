// Installs what JOEBOT needs when it is missing or out of date, so a fresh
// clone or a git pull just works. Runs before start, dev, setup and the
// joebot command. Uses Node alone, since nothing else may be installed yet.
import '../server/nodecheck.js';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

export const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWindows = process.platform === 'win32';

// npm keeps a record of what it installed inside node_modules. Compare it
// with the lockfile. A missing optional package is fine: it belongs to
// another system.
export function needsInstall(folder = root) {
  const packages = file => {
    try {
      return JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8')).packages || {};
    } catch {
      return null;
    }
  };
  const wanted = packages('package-lock.json');
  const installed = packages(path.join('node_modules', '.package-lock.json'));
  if (!wanted) {
    return false;
  }
  return Object.entries(wanted).some(([name, info]) => {
    if (!name || info.dev || info.link) {
      return false;
    }
    const have = installed?.[name];
    return have ? have.version !== info.version : !info.optional && !info.devOptional;
  });
}

// The arguments are fixed text, so the shell Windows needs for npm.cmd never
// sees anything from outside.
export function npm(args, options = {}) {
  return spawnSync(isWindows ? 'npm.cmd' : 'npm', args, {cwd: root, stdio: 'inherit', shell: isWindows, ...options});
}

export function ensureInstalled() {
  if (!needsInstall()) {
    return;
  }
  const first = !fs.existsSync(path.join(root, 'node_modules'));
  console.error(`${first ? 'Installing' : 'Updating'} what JOEBOT needs. This happens once.`);
  // npm install, not npm ci: ci deletes everything first, which would break a
  // working copy when the network drops. no save leaves the lockfile alone.
  // Output goes to standard error so joebot -p stays clean for pipes.
  const result = npm(['install', '--no-save', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'], {
    stdio: ['ignore', 2, 2]
  });
  if (result.error || result.status !== 0 || needsInstall()) {
    console.error(
      result.error?.code === 'ENOENT'
        ? 'npm was not found. Install Node.js from https://nodejs.org, which includes it.'
        : `The install did not finish. Check your internet connection, then run npm ci in ${root}`
    );
    process.exit(1);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  ensureInstalled();
}
