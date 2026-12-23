// Lists the files of a project for search_code and find_files, leaving out
// what git ignores: build output and packages buried the real matches.
import {execFile} from 'child_process';
import {promises as fs} from 'fs';
import path from 'path';
import {mayHoldSecrets} from './secrets.js';

const MAX_FILES = 50000;
const GIT_TIMEOUT_MS = 15000;
// Skipped when git cannot say what is ignored.
const GENERATED = new Set([
  'node_modules', '.git', 'dist', 'build', 'out', 'coverage', 'target', 'vendor', 'venv', '.venv',
  '__pycache__', '.next', '.nuxt', '.cache', '.gradle', '.turbo', '.idea'
]);

// Files git tracks or would track, relative to directory, or null without git.
// A downloaded project can name a program for git to run as its file monitor,
// so that is turned off.
function fromGit(directory, signal) {
  return new Promise(resolve => {
    execFile(
      'git',
      ['--no-optional-locks', '-c', 'core.fsmonitor=false', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'],
      {cwd: directory, maxBuffer: 64 * 1024 * 1024, timeout: GIT_TIMEOUT_MS, windowsHide: true, signal},
      (error, stdout) => resolve(error ? null : [...new Set(stdout.split('\0').filter(Boolean))])
    );
  });
}

async function fromDisk(directory, signal) {
  const found = [];
  const waiting = [''];
  while (waiting.length && found.length < MAX_FILES) {
    signal?.throwIfAborted();
    const folder = waiting.shift();
    const entries = await fs.readdir(path.join(directory, folder), {withFileTypes: true}).catch(() => []);
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      const name = folder ? `${folder}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        if (!GENERATED.has(entry.name)) {
          waiting.push(name);
        }
      } else if (entry.isFile()) {
        found.push(name);
      }
    }
  }
  return found;
}

// Paths use forward slashes on every system and never include a file that
// may hold secrets.
export async function projectFiles(directory, signal) {
  const listed = await fromGit(directory, signal);
  signal?.throwIfAborted();
  // Nothing from git also means a folder that git ignores. Asking for it by
  // name is reason enough to look inside.
  const names = listed?.length ? listed.sort() : await fromDisk(directory, signal);
  const open = names.filter(name => !mayHoldSecrets(name));
  return {names: open.slice(0, MAX_FILES), incomplete: open.length >= MAX_FILES};
}

// One path part against one pattern part, where * is any text and ? any one
// character. No regular expression, so no pattern can make it hang.
function partMatches(text, pattern) {
  let t = 0;
  let p = 0;
  let star = -1;
  let mark = 0;
  while (t < text.length) {
    if (pattern[p] === '*') {
      star = p++;
      mark = t;
    } else if (p < pattern.length && (pattern[p] === '?' || pattern[p] === text[t])) {
      t++;
      p++;
    } else if (star >= 0) {
      p = star + 1;
      t = ++mark;
    } else {
      return false;
    }
  }
  while (pattern[p] === '*') {
    p++;
  }
  return p === pattern.length;
}

function partsMatch(parts, patterns) {
  // reached[i] is true when the patterns so far can match the first i parts.
  let reached = Array(parts.length + 1).fill(false);
  reached[0] = true;
  for (const pattern of patterns) {
    const next = Array(parts.length + 1).fill(false);
    for (let i = 0; i <= parts.length; i++) {
      next[i] = pattern === '**' ? reached[i] || (i > 0 && next[i - 1]) : i > 0 && reached[i - 1] && partMatches(parts[i - 1], pattern);
    }
    reached = next;
  }
  return reached[parts.length];
}

function expandBraces(pattern) {
  let list = [pattern];
  for (let round = 0; round < 4; round++) {
    list = list.flatMap(item => {
      const found = item.match(/\{([^{}]*,[^{}]*)\}/);
      return found ? found[1].split(',').map(choice => item.replace(found[0], () => choice)) : [item];
    });
  }
  return list.slice(0, 200);
}

// A pattern without a slash is a file name and matches in every folder.
export function globMatcher(pattern) {
  const patterns = expandBraces(String(pattern).trim().toLowerCase().replace(/^\.\//, '')).map(item =>
    item.includes('/') ? item.replace(/^\//, '').replace(/\/$/, '/**').split('/') : ['**', item]
  );
  return name => {
    const parts = name.toLowerCase().split('/');
    return patterns.some(item => partsMatch(parts, item));
  };
}
