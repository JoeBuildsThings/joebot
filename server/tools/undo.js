// Undo for file changes. Before a tool changes a file, the old contents are
// saved here, on disk, so /undo still works after the terminal was closed.
// Commands are not covered: only write_file and edit_file come through here.
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';

const DATA = process.env.JOEBOT_DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'data');
const DIR = path.join(DATA, 'undo');
const MAX_RECORDS = 100;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;

let turn = `${Date.now()}`;
let sequence = 0;

const hash = buffer => crypto.createHash('sha256').update(buffer).digest('hex');

// Changes made for one message are undone together.
export function beginTurn() {
  turn = `${Date.now()}_${++sequence}`;
}

function files() {
  try {
    return fs.readdirSync(DIR).filter(name => name.endsWith('.json')).sort();
  } catch {
    return [];
  }
}

function prune() {
  const names = files().reverse();
  let total = 0;
  names.forEach((name, index) => {
    const file = path.join(DIR, name);
    total += fs.statSync(file).size;
    // The newest one always stays, whatever its size.
    if (index > 0 && (index >= MAX_RECORDS || total > MAX_TOTAL_BYTES)) {
      fs.rmSync(file, {force: true});
    }
  });
}

// Saves one change and returns a function that forgets it again, for a write
// that then fails.
export function record({project, target, shown, before, after}) {
  fs.mkdirSync(DIR, {recursive: true, mode: 0o700});
  const name = `${String(Date.now()).padStart(15, '0')}_${String(++sequence).padStart(6, '0')}.json`;
  const file = path.join(DIR, name);
  const entry = {turn, project, target, shown, before: before && before.toString('base64'), after: hash(after)};
  fs.writeFileSync(file, JSON.stringify(entry), {mode: 0o600});
  prune();
  return () => fs.rmSync(file, {force: true});
}

// The files changed for the newest message in this project, each with the
// contents it had before that message and the hash it should have now.
export function lastChange(project) {
  const entries = files()
    .map(name => {
      try {
        return {...JSON.parse(fs.readFileSync(path.join(DIR, name), 'utf8')), name};
      } catch {
        return null;
      }
    })
    .filter(entry => entry?.project === project);
  const latest = entries.at(-1);
  if (!latest) {
    return null;
  }
  const names = [];
  const changed = new Map();
  for (const entry of entries.filter(item => item.turn === latest.turn)) {
    names.push(entry.name);
    const first = changed.get(entry.target);
    changed.set(entry.target, {
      target: entry.target,
      shown: entry.shown,
      before: first ? first.before : entry.before === null ? null : Buffer.from(entry.before, 'base64'),
      after: entry.after
    });
  }
  return {
    files: [...changed.values()],
    matches: (file, buffer) => buffer !== null && hash(buffer) === file.after,
    forget: () => names.forEach(name => fs.rmSync(path.join(DIR, name), {force: true}))
  };
}
