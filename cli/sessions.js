import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';

// JOEBOT_DATA_DIR lets tests use a scratch folder instead of the real data.
const DATA = process.env.JOEBOT_DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
const DIR = path.join(DATA, 'sessions');
const WEB_FILE = path.join(DATA, 'conversations.json');
const WEB_PREFIX = 'web_';

export function newSessionId() {
  const d = new Date();
  const pad = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}_${Math.random().toString(36).slice(2, 5)}`;
}

// Returns null on success or the error message, so the UI can say so.
export function saveSession(session) {
  try {
    fs.mkdirSync(DIR, {recursive: true});
    const file = path.join(DIR, session.id + '.json');
    const temp = file + '.tmp';
    fs.writeFileSync(temp, JSON.stringify({...session, updated: Date.now()}));
    fs.renameSync(temp, file);
    return null;
  } catch (error) {
    return error.message;
  }
}

function cliSessions() {
  try {
    return fs
      .readdirSync(DIR)
      .filter(name => name.endsWith('.json'))
      .map(name => {
        try {
          const data = JSON.parse(fs.readFileSync(path.join(DIR, name), 'utf8'));
          return {
            id: data.id,
            title: data.title || 'Untitled',
            updated: data.updated || 0,
            count: (data.items || []).length,
            source: 'cli'
          };
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  } catch {
    return [];
  }
}

// Chats saved by the older web UI and REPL. Read only: JOEBOT never writes
// this file, a resumed web chat continues as a new CLI session.
function readWebStore() {
  try {
    const data = JSON.parse(fs.readFileSync(WEB_FILE, 'utf8'));
    return data && typeof data === 'object' ? data : {};
  } catch {
    return {};
  }
}

function webSessions() {
  return Object.values(readWebStore())
    .filter(chat => chat && Array.isArray(chat.messages) && chat.messages.length)
    .map(chat => ({
      id: WEB_PREFIX + chat.id,
      title: chat.title || 'Untitled',
      updated: Date.parse(chat.updatedAt) || 0,
      count: chat.messages.filter(message => message.role === 'user').length,
      source: 'web'
    }));
}

export function listSessions() {
  return [...cliSessions(), ...webSessions()].sort((a, b) => b.updated - a.updated);
}

function loadWebSession(id) {
  const chat = readWebStore()[id.slice(WEB_PREFIX.length)];
  if (!chat || !Array.isArray(chat.messages)) {
    return null;
  }
  const messages = chat.messages
    .filter(message => (message.role === 'user' || message.role === 'assistant') && typeof message.content === 'string')
    .map(message => ({role: message.role, content: message.content}));
  const items = [];
  messages.forEach((message, i) => {
    if (message.role === 'user') {
      const next = messages[i + 1];
      items.push({
        id: `${id}_${i}`,
        input: message.content,
        reply: next?.role === 'assistant' ? next.content : '',
        events: []
      });
    }
  });
  return {
    id: newSessionId(),
    created: Date.parse(chat.createdAt) || Date.now(),
    title: chat.title || 'Untitled',
    messages,
    items,
    source: 'web'
  };
}

export function loadSession(id) {
  if (String(id).startsWith(WEB_PREFIX)) {
    return loadWebSession(id);
  }
  try {
    return JSON.parse(fs.readFileSync(path.join(DIR, id + '.json'), 'utf8'));
  } catch {
    return null;
  }
}

export function ago(ms) {
  const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}
