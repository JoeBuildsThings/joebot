import fs from 'fs';
import os from 'os';
import path from 'path';
import {fileURLToPath} from 'url';

// Saved chats, one file each, named by the number people type to open them.
// The launcher reads this before it enters a chat's folder, so nothing here
// may import server/platform.js, which fixes the project folder when it loads.

// JOEBOT_DATA_DIR lets tests use a scratch folder instead of the real data.
const DATA = process.env.JOEBOT_DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
const DIR = path.join(DATA, 'sessions');
const FIRST_NUMBER = 10001;
// The highest number of a deleted chat, so no number is ever given out twice.
const DELETED = path.join(DIR, 'deleted');
// Chats the web page kept apart before it shared this store.
const OLD_WEB_FILE = path.join(DATA, 'conversations.json');

const fileOf = number => path.join(DIR, `${number}.json`);

function fileNames() {
  try {
    return fs.readdirSync(DIR);
  } catch {
    return [];
  }
}

function numbers() {
  return fileNames()
    .filter(name => /^\d+\.json$/.test(name))
    .map(name => parseInt(name, 10));
}

function highestDeleted() {
  try {
    return Number(fs.readFileSync(DELETED, 'utf8')) || 0;
  } catch {
    return 0;
  }
}

// Takes the next number by creating its file, which only one process can do.
function claimNumber() {
  fs.mkdirSync(DIR, {recursive: true});
  for (let number = Math.max(FIRST_NUMBER - 1, highestDeleted(), ...numbers()) + 1; ; number++) {
    try {
      fs.closeSync(fs.openSync(fileOf(number), 'wx', 0o600));
      return number;
    } catch (error) {
      if (error.code !== 'EEXIST') {
        throw error;
      }
    }
  }
}

function write(number, session) {
  const temp = `${fileOf(number)}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify({...session, number}), {mode: 0o600});
  fs.renameSync(temp, fileOf(number));
}

let numbered = false;

// Chats from before numbers get one, once. Moving a file is a single step, so
// two JOEBOTs starting together cannot copy a chat twice or lose it.
function numberOldChats() {
  if (numbered) {
    return;
  }
  numbered = true;
  // The old names begin with the date, so this is oldest first.
  for (const name of fileNames().filter(name => /^\d{8}_.*\.json$/.test(name)).sort()) {
    const number = claimNumber();
    try {
      fs.renameSync(path.join(DIR, name), fileOf(number));
    } catch {
      fs.rmSync(fileOf(number), {force: true});
    }
  }
  numberOldWebChats();
}

function numberOldWebChats() {
  const kept = path.join(DATA, 'conversations.old.json');
  let chats;
  try {
    fs.renameSync(OLD_WEB_FILE, kept);
    chats = Object.values(JSON.parse(fs.readFileSync(kept, 'utf8')) || {});
  } catch {
    return;
  }
  for (const chat of chats) {
    if (!Array.isArray(chat?.messages) || !chat.messages.length) {
      continue;
    }
    const messages = chat.messages
      .filter(message => ['user', 'assistant'].includes(message.role) && typeof message.content === 'string')
      .map(({role, content}) => ({role, content}));
    const items = messages.flatMap((message, i) =>
      message.role === 'user'
        ? [{id: String(i), input: message.content, reply: messages[i + 1]?.role === 'assistant' ? messages[i + 1].content : '', events: []}]
        : []
    );
    const updated = Date.parse(chat.updatedAt) || Date.now();
    const number = claimNumber();
    write(number, {created: Date.parse(chat.createdAt) || updated, updated, title: chat.title || 'Untitled', messages, items});
    fs.utimesSync(fileOf(number), updated / 1000, updated / 1000);
  }
}

export function loadSession(number) {
  numberOldChats();
  if (!/^\d{5,}$/.test(String(number))) {
    return null;
  }
  try {
    const session = JSON.parse(fs.readFileSync(fileOf(number), 'utf8'));
    const list = value => (Array.isArray(value) ? value : []);
    return {...session, number: Number(number), messages: list(session.messages), items: list(session.items)};
  } catch {
    return null;
  }
}

// Saves a chat and returns {number, updated, forked}, or {problem} so the
// screen can say it. Pass back what the last save or load gave: when the file
// has changed since, the chat is open in another window too, and this one is
// saved under a number of its own instead of over the other.
export function saveSession(session) {
  try {
    numberOldChats();
    const saved = session.number ? loadSession(session.number) : null;
    const forked = Boolean(saved) && saved.updated !== session.updated;
    const number = session.number && !forked ? session.number : claimNumber();
    // Always later than the last save, even within one millisecond.
    const updated = Math.max(Date.now(), (saved?.updated || 0) + 1);
    write(number, {...session, updated});
    return {number, updated, forked};
  } catch (error) {
    return {problem: error.message};
  }
}

export function deleteSession(number) {
  if (!loadSession(number)) {
    return false;
  }
  fs.writeFileSync(DELETED, String(Math.max(Number(number), highestDeleted())));
  fs.rmSync(fileOf(number));
  return true;
}

// By the file's own time, so a long history is not read in full to sort it.
function newestFirst() {
  numberOldChats();
  return numbers()
    .map(number => ({number, time: fs.statSync(fileOf(number), {throwIfNoEntry: false})?.mtimeMs || 0}))
    .sort((a, b) => b.time - a.time || b.number - a.number)
    .map(({number}) => number);
}

export function listSessions(limit = Infinity) {
  const list = [];
  for (const number of newestFirst()) {
    if (list.length >= limit) {
      break;
    }
    const session = loadSession(number);
    if (session) {
      const {title = 'Untitled', updated = 0, folder = null, items} = session;
      list.push({number, title, updated, folder, count: items.length});
    }
  }
  return list;
}

// Real paths, so a link or another spelling of the same folder still matches.
export function sameFolder(a, b) {
  const real = folder => {
    try {
      return fs.realpathSync.native(folder);
    } catch {
      return path.resolve(folder);
    }
  };
  return real(a) === real(b);
}

// The folder JOEBOT may touch is fixed when it starts, so a chat from another
// one would change files in the wrong project. A folder that is gone does not
// count: that chat can go on anywhere.
export function worksElsewhere({folder}) {
  return Boolean(folder) && fs.existsSync(folder) && !sameFolder(folder, process.cwd());
}

export function lastSessionIn(folder) {
  for (const number of newestFirst()) {
    const session = loadSession(number);
    if (session?.folder && sameFolder(session.folder, folder)) {
      return session;
    }
  }
  return null;
}

export function ago(ms) {
  const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

export function shortPath(target) {
  const home = os.homedir();
  return target === home ? '~' : target.startsWith(home + path.sep) ? '~' + target.slice(home.length) : target;
}

// What JOEBOT says when it ends. A chat's number is shown then, and not when
// the chat is opened. The command has its own line, so it is easy to copy.
export const howToResume = (number, web = false) => `Resume this session with:\njoebot ${web ? '--web ' : ''}--session ${number}`;

// One chat of a list. The folder is named only when it is not this one.
export function sessionLine({number, title, updated, count, folder}) {
  const about = [ago(updated), `${count} ${count === 1 ? 'message' : 'messages'}`];
  if (folder && !sameFolder(folder, process.cwd())) {
    about.push(shortPath(folder));
  }
  return `${number}  ${title} (${about.join(', ')})`;
}
