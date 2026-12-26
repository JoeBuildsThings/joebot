// Opens one web page and returns its text. A page is written by a stranger and
// its address can carry something out of this machine, so:
// * a page opens without asking only at an address the user typed or a search
//   returned, letter for letter;
// * a public name that leads to a private address is refused at the moment of
//   connecting, so it cannot change in between;
// * a move to another site goes back to the model as a new address to ask for.
import dns from 'dns';
import http from 'http';
import https from 'https';
import net from 'net';
import {pipeline} from 'stream';
import zlib from 'zlib';
import {pageText, withoutInvisible} from './html.js';
import {READ_RESULT_CHARS, fitJson, jsonLength} from './filesystem.js';
import {holdsSecret} from './shell.js';

const TIMEOUT_MS = 20000;
const MAX_BYTES = 3 * 1024 * 1024;
const MAX_MOVES = 5;
const KEPT_PAGES = 8;
// Room for the other fields of a result.
const OVERHEAD_CHARS = 1200;

// ---------- Addresses ----------

const V4_PRIVATE = [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4]];
const V6_PRIVATE = [['::', 128], ['::1', 128], ['fc00::', 7], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8], ['2001::', 32], ['2002::', 16]];
// Cloud machines hand out their own keys here to anyone who asks.
const V4_LINK_LOCAL = [['169.254.0.0', 16]];
const V6_LINK_LOCAL = [['fd00:ec2::254', 128]];

// Phones on a network without IPv4 see such addresses inside 64:ff9b::/96, so
// each range is listed in that form too.
function ranges(v4, v6) {
  const list = new net.BlockList();
  for (const [address, bits] of v4) {
    list.addSubnet(address, bits, 'ipv4');
    list.addSubnet(`64:ff9b::${address}`, 96 + bits, 'ipv6');
  }
  for (const [address, bits] of v6) {
    list.addSubnet(address, bits, 'ipv6');
  }
  return list;
}

const LINK_LOCAL = ranges(V4_LINK_LOCAL, V6_LINK_LOCAL);
const PRIVATE = ranges([...V4_PRIVATE, ...V4_LINK_LOCAL], [...V6_PRIVATE, ...V6_LINK_LOCAL]);

const inList = (list, address) => list.check(address, net.isIPv6(address) ? 'ipv6' : 'ipv4');

export function isPrivateAddress(address) {
  return !net.isIP(address) || inList(PRIVATE, address);
}

const hostOf = url => url.hostname.replace(/^\[|\]$/g, '').toLowerCase();

// Something on this machine or network, named as such: a server being built,
// a router. Reading it can be useful, and always asks.
function isOwn(url) {
  const host = hostOf(url);
  return net.isIP(host) ? isPrivateAddress(host) : !host.includes('.') || /\.(localhost|local|lan|test|internal)$/.test(host);
}

function refusal(address, own) {
  if (net.isIP(address) && inList(LINK_LOCAL, address)) {
    return 'That address belongs to the machine itself and can give out its keys, so it is never opened.';
  }
  return !own && isPrivateAddress(address) ? 'That public name leads to your own machine or network, so it was not opened.' : null;
}

function parse(value) {
  let url;
  try {
    url = new URL(String(value ?? ''));
  } catch {
    url = null;
  }
  if (!url || !['http:', 'https:'].includes(url.protocol)) {
    throw new Error('Give a full web address that starts with http or https.');
  }
  if (url.username || url.password) {
    throw new Error('That address holds a name or password, so it was not opened.');
  }
  if (holdsSecret(url.href)) {
    throw new Error('That address holds something like a key or password, so it was not opened.');
  }
  const host = hostOf(url);
  const problem = net.isIP(host) ? refusal(host, true) : null;
  if (problem) {
    throw new Error(problem);
  }
  url.hash = '';
  return url;
}

// ---------- Which addresses open without asking ----------

const known = new Set();
const ADDRESS = /(?<![\w@.-])(?:https?:\/\/)?[\w-]+(?:\.[\w-]+)+(?::\d+)?(?:[/?][^\s<>"'`]*)?/gi;
const keyOf = url => url.host + url.pathname.replace(/\/+$/, '') + url.search;

// Remembers the addresses in what the user typed, or in search results.
export function noteAddresses(text) {
  for (const [found] of String(text ?? '').matchAll(ADDRESS)) {
    for (const address of [found, found.replace(/[.,;:!?)\]}]{1,9}$/, '')]) {
      try {
        known.add(keyOf(new URL(/^https?:/i.test(address) ? address : `https://${address}`)));
      } catch {
        // Not an address after all.
      }
    }
  }
}

// An address that would be refused does not ask, the model just hears why.
export function needsAsking({url}) {
  try {
    const address = parse(url);
    return isOwn(address) || !known.has(keyOf(address));
  } catch {
    return false;
  }
}

// ---------- Fetching ----------

function connect(url, {signal, resolve}) {
  const own = isOwn(url);
  // Node connects to exactly the addresses given back here.
  const lookup = (name, options, done) =>
    resolve(name, {...options, all: true}, (error, found) => {
      const list = [found].flat();
      const problem = error || list.map(({address}) => refusal(address, own)).find(Boolean);
      if (problem) {
        done(error || new Error(problem));
      } else if (options.all) {
        done(null, list);
      } else {
        done(null, list[0].address, list[0].family);
      }
    });
  return new Promise((done, fail) => {
    const headers = {
      'user-agent': 'joebot (+https://github.com/JoeBuildsThings/joebot)',
      accept: 'text/markdown, text/html;q=0.9, text/plain;q=0.8, */*;q=0.5',
      'accept-encoding': 'gzip, br'
    };
    const client = url.protocol === 'https:' ? https : http;
    client.get(url, {headers, lookup, signal, agent: false}, done).on('error', fail);
  });
}

// Reads at most MAX_BYTES, counted after unpacking. A page that is cut off,
// by size or by a slow connection, is still worth reading.
async function readBody(response, stopped) {
  const packing = String(response.headers['content-encoding'] || '').toLowerCase();
  const unpack = {gzip: zlib.createGunzip, 'x-gzip': zlib.createGunzip, br: zlib.createBrotliDecompress}[packing];
  const stream = unpack ? pipeline(response, unpack(), () => {}) : response;
  const chunks = [];
  let size = 0;
  let cut = false;
  try {
    for await (const chunk of stream) {
      chunks.push(chunk);
      size += chunk.length;
      if (size >= MAX_BYTES) {
        cut = true;
        break;
      }
    }
  } catch (error) {
    if (!size || stopped()) {
      throw error;
    }
    cut = true;
  } finally {
    response.destroy();
  }
  return {bytes: Buffer.concat(chunks).subarray(0, MAX_BYTES), cut};
}

function decodeBytes(bytes, contentType) {
  const label = contentType.match(/charset=["']?([\w-]+)/i)?.[1] || bytes.toString('latin1', 0, 2048).match(/<meta[^<>]{0,200}charset=["']?([\w-]+)/i)?.[1] || 'utf-8';
  try {
    return new TextDecoder(label).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

const READABLE = /^text\/|json|xml|javascript|yaml|toml|markdown/;

function plainText(bytes, contentType, address) {
  const type = contentType.split(';')[0].trim().toLowerCase();
  if ((type && !READABLE.test(type)) || (!type && bytes.subarray(0, 8192).includes(0))) {
    throw new Error(`That address holds ${type || 'a file that is not text'}, which cannot be read as text.`);
  }
  const text = decodeBytes(bytes, contentType);
  const page = /html/.test(type) || (!type && /^\s*</.test(text)) ? pageText(text, address) : {title: '', text: withoutInvisible(text).trim()};
  if (!page.text) {
    throw new Error('That page has no text in it. It is probably put together by JavaScript in a browser, which JOEBOT does not run.');
  }
  return page;
}

// One site: the same name with or without www, on the same port. Moving from
// http to https is not leaving it.
function sameSite(a, b) {
  const name = url => hostOf(url).replace(/^www\./, '');
  return name(a) === name(b) && (a.port === b.port || (!a.port && !b.port));
}

async function open(url, options) {
  for (let moves = 0; moves <= MAX_MOVES; moves++) {
    const response = await connect(url, options);
    const {location} = response.headers;
    if ([301, 302, 303, 307, 308].includes(response.statusCode) && location) {
      response.destroy();
      const next = new URL(location, url);
      if (!sameSite(url, next)) {
        return {url, movedTo: next.href};
      }
      url = parse(next.href);
      continue;
    }
    if (response.statusCode < 200 || response.statusCode > 299) {
      response.destroy();
      throw new Error(`${url.host} answered with status ${response.statusCode} ${response.statusMessage || ''}`.trim() + '.');
    }
    const contentType = String(response.headers['content-type'] || '');
    const {bytes, cut} = await readBody(response, options.stopped);
    return {url, cut, ...plainText(bytes, contentType, url.href)};
  }
  throw new Error(`${url.host} moved too many times, so it was not opened.`);
}

function explain(error, url, stopped, seconds) {
  if (stopped()) {
    return 'Stopped by the user.';
  }
  if (error.name === 'TimeoutError' || error.name === 'AbortError') {
    return `${url.host} did not answer within ${seconds} seconds.`;
  }
  const reasons = {
    ENOTFOUND: `There is no site called ${url.hostname}, or there is no internet connection.`,
    EAI_AGAIN: `${url.hostname} could not be looked up. Check the internet connection.`,
    ECONNREFUSED: `Nothing is answering at ${url.host}.`
  };
  return reasons[error.code] || error.message || `${url.host} could not be reached.`;
}

// ---------- Parts ----------

// Breaks long text at line ends into parts that each fit one tool result.
function split(text, room) {
  const parts = [];
  let part = [];
  let used = 0;
  const finish = () => {
    if (part.length) {
      parts.push(part.join('\n'));
    }
    part = [];
    used = 0;
  };
  for (let line of text.split('\n')) {
    while (jsonLength(line) > room) {
      finish();
      const start = fitJson(line, room);
      parts.push(start);
      line = line.slice(start.length);
    }
    const size = jsonLength(line) + 2;
    if (used + size > room) {
      finish();
    }
    part.push(line);
    used += size;
  }
  finish();
  return parts;
}

// The last few pages, so that the next part does not download them again.
const pages = new Map();

function keep(key, page) {
  pages.delete(key);
  pages.set(key, page);
  if (pages.size > KEPT_PAGES) {
    pages.delete(pages.keys().next().value);
  }
}

export async function readPage({url: asked, part = 1}, {signal, timeout = TIMEOUT_MS, lookup: resolve = dns.lookup} = {}) {
  const url = parse(asked);
  const number = Math.max(1, Math.floor(Number(part)) || 1);
  let page = number > 1 ? pages.get(url.href) : null;
  if (!page) {
    const stopped = () => Boolean(signal?.aborted);
    const limit = AbortSignal.timeout(timeout);
    let opened;
    try {
      opened = await open(url, {signal: signal ? AbortSignal.any([signal, limit]) : limit, stopped, resolve});
    } catch (error) {
      throw new Error(explain(error, url, stopped, Math.round(timeout / 100) / 10));
    }
    if (opened.movedTo) {
      return {url: opened.url.href, moved_to: opened.movedTo, note: 'This page moved to another site. To read it there, call read_page again with that address.'};
    }
    page = {url: opened.url.href, title: opened.title, cut: opened.cut, parts: split(opened.text, READ_RESULT_CHARS - OVERHEAD_CHARS)};
    keep(url.href, page);
  }
  const total = page.parts.length;
  if (number > total) {
    throw new Error(`That page has ${total} ${total === 1 ? 'part' : 'parts'}, so there is no part ${number}.`);
  }
  const notes = [
    page.cut ? 'The page did not arrive in full, so only the first piece of it is here.' : '',
    number < total ? `For more, call read_page with part ${number + 1}.` : ''
  ].filter(Boolean);
  return {
    url: page.url.length > 400 ? `${page.url.slice(0, 400)}...` : page.url,
    ...(page.title ? {title: page.title.slice(0, 200)} : {}),
    part: `${number} of ${total}`,
    text: page.parts[number - 1],
    ...(notes.length ? {note: notes.join(' ')} : {})
  };
}
