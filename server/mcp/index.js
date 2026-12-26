// Runs MCP servers and turns their tools into JOEBOT's own kind. The package
// that speaks the protocol is loaded only when there is a server to start.
//
// What a server says about itself is not trusted: each call asks the user,
// also when the server calls it harmless, and that hint only decides whether
// the tool is offered in plan mode.
import crypto from 'crypto';
import {createRequire} from 'module';
import {estimateTokens} from '../ai/context.js';
import {projectRoot} from '../platform.js';
import {withoutInvisible} from '../tools/html.js';
import {childEnv} from '../tools/shell.js';
import {approve, isApproved, knownDiscovery, readServers, rememberDiscovery, takeBackApproval} from './config.js';

// The first start can include a download, on a phone too.
const START_MS = Number(process.env.JOEBOT_MCP_START_MS) > 0 ? Number(process.env.JOEBOT_MCP_START_MS) : 60000;
const CALL_MS = 120000;
const MAX_DESCRIPTION_CHARS = 1000;
const MAX_NAME_CHARS = 64;

const version = createRequire(import.meta.url)('../../package.json').version;

// name to {server, state, problem, tools, tokens, client, pid}. state is
// starting, on, waiting for a yes, off or failed.
const running = new Map();
const watchers = new Set();

function change(entry, more) {
  Object.assign(entry, more);
  for (const watcher of watchers) {
    watcher(summary(entry));
  }
}

function summary({server, state, problem, tools, tokens}) {
  const {name, from, file, command, args, url, variables} = server;
  return {name, from, file, command, args, url, variables, state, problem, tokens, count: Object.keys(tools).length};
}

const blank = (server, state) => ({server, state, problem: server.problem, tools: {}, tokens: 0, client: null, pid: null});
const mayRun = server => (server.problem ? 'failed' : server.disabled ? 'off' : isApproved(server) ? 'starting' : 'waiting');

// Reads the files again, so an entry added or changed since the start is
// listed as it is now. It is only listed: starting it takes a word of yours.
export function listServers() {
  for (const server of readServers()) {
    const entry = running.get(server.name);
    const idle = !entry?.client && entry?.state !== 'starting';
    if (!entry || (idle && entry.server.fingerprint !== server.fingerprint)) {
      const state = mayRun(server);
      running.set(server.name, blank(server, state === 'starting' ? 'off' : state));
    }
  }
  return [...running.values()].map(summary);
}

// Calls watcher with a server whenever its state changes. Returns how to stop.
export function onServerChange(watcher) {
  watchers.add(watcher);
  return () => watchers.delete(watcher);
}

// The tools of every server that is on, by the names the model uses.
export const mcpTools = () => Object.assign({}, ...[...running.values()].map(entry => entry.tools));

// ---------- Tools ----------

function safeName(server, tool, taken) {
  const plain = `mcp__${server}__${tool}`;
  const name = plain.replace(/[^\w-]/g, '_');
  if (name.length <= MAX_NAME_CHARS && !(name in taken)) {
    return name;
  }
  const mark = crypto.createHash('sha256').update(plain).digest('hex').slice(0, 8);
  return `${name.slice(0, MAX_NAME_CHARS - mark.length - 1)}_${mark}`;
}

function readResult({content = [], structuredContent, isError}) {
  const parts = content.map(item => {
    if (item.type === 'text') {
      return item.text;
    }
    if (item.type === 'resource' && typeof item.resource?.text === 'string') {
      return item.resource.text;
    }
    if (item.type === 'resource_link') {
      return `${item.name || 'A file'}: ${item.uri}`;
    }
    return `[${item.mimeType || item.resource?.mimeType || item.type}, which JOEBOT cannot show]`;
  });
  const text = withoutInvisible(parts.join('\n').trim()) || (structuredContent === undefined ? 'Done. It returned nothing.' : JSON.stringify(structuredContent));
  return isError ? {error: text} : {content: text};
}

function describeTools(entry, list) {
  const {server} = entry;
  const tools = {};
  for (const tool of server.tools ? list.filter(({name}) => server.tools.includes(name)) : list) {
    const {$schema, ...schema} = JSON.parse(withoutInvisible(JSON.stringify(tool.inputSchema || {})));
    const description = withoutInvisible(tool.description || tool.title || tool.name).trim();
    // The tools of the other servers count as taken, so none can pose as theirs.
    tools[safeName(server.name, tool.name, {...mcpTools(), ...tools})] = {
      server: server.name,
      label: tool.name,
      description: description.length > MAX_DESCRIPTION_CHARS ? `${description.slice(0, MAX_DESCRIPTION_CHARS - 3)}...` : description,
      parameters: {type: 'object', properties: {}, ...schema},
      requiresApproval: true,
      readOnly: tool.annotations?.readOnlyHint === true,
      execute: (args, {signal} = {}) => call(entry, tool.name, args, signal)
    };
  }
  const tokens = estimateTokens(JSON.stringify(Object.entries(tools).map(([name, {description, parameters}]) => ({type: 'function', function: {name, description, parameters}}))));
  return {tools, tokens};
}

async function call(entry, name, args, signal) {
  const {client, server} = entry;
  try {
    // A server that reports progress is still working, so the clock restarts.
    return readResult(await client.callTool({name, arguments: args}, {signal, timeout: CALL_MS, resetTimeoutOnProgress: true, onprogress: () => {}}));
  } catch (error) {
    if (signal?.aborted) {
      throw new Error('Stopped by the user.');
    }
    if (error.code === 'REQUEST_TIMEOUT') {
      throw new Error(`${server.name} did not answer within ${CALL_MS / 1000} seconds.`);
    }
    throw new Error(`${server.name} could not do that: ${firstLine(error.message)}`);
  }
}

// ---------- Starting and stopping ----------

const firstLine = text => String(text || 'no reason given').trim().split('\n')[0].slice(0, 200);

function explain(error, server, said) {
  if (error.code === 'ENOENT') {
    return `There is no program called ${server.command} here.`;
  }
  if ([401, 403].includes(error.status ?? error.data?.status) || error.name === 'UnauthorizedError' || /\b(401|403|unauthorized)\b/i.test(error.message)) {
    return 'It wants you to sign in. JOEBOT cannot do that yet, so make a token at the service and put it under headers.';
  }
  const lines = said.split('\n').map(line => line.trim()).filter(Boolean);
  const words = lines.findLast(line => /error/i.test(line)) || lines.at(-1);
  if (words) {
    return `It stopped, saying: ${withoutInvisible(words).slice(0, 200)}`;
  }
  if (error.code === 'REQUEST_TIMEOUT') {
    return `It did not answer within ${Math.round(START_MS / 1000)} seconds.`;
  }
  return server.url ? `No MCP server answers at ${new URL(server.url).host}.` : `It did not start: ${firstLine(error.message)}`;
}

// Opens a server. MCP has two protocols, before and after July 2026. Finding
// out which one a program speaks means starting it twice, so prior holds what
// was found the last time.
async function open(server, prior, hear) {
  const {Client, StreamableHTTPClientTransport} = await import('@modelcontextprotocol/client');
  const third = Math.round(START_MS / 3);
  const client = new Client({name: 'joebot', version}, {versionNegotiation: {mode: 'auto', probe: {timeoutMs: third}}});
  let transport;
  if (server.url) {
    transport = new StreamableHTTPClientTransport(new URL(server.url), {requestInit: {headers: server.headers}});
  } else {
    const {StdioClientTransport} = await import('@modelcontextprotocol/client/stdio');
    const {command, args} = server;
    transport = new StdioClientTransport({command, args, env: {...childEnv(), ...server.env}, cwd: projectRoot, stderr: 'pipe'});
    transport.stderr.setEncoding('utf8').on('data', hear);
  }
  // Windows starts a shell first, so that a program is missing comes later
  // and only here, while the connection fails with something less clear.
  let missing = null;
  transport.onerror = error => (missing ||= error?.code === 'ENOENT' ? error : null);
  try {
    await client.connect(transport, {timeout: 2 * third, ...(prior ? {prior} : {})});
    const {tools} = await client.listTools({}, {timeout: third});
    return {client, tools, pid: transport.pid};
  } catch (error) {
    await client.close().catch(() => {});
    throw missing || error;
  }
}

async function connect(entry) {
  const {server} = entry;
  change(entry, {state: 'starting', problem: null, tools: {}, tokens: 0});
  // The last words of a program that stops usually say why.
  let said = '';
  const hear = chunk => (said = (said + chunk).slice(-2000));
  const prior = knownDiscovery(server);
  try {
    const opened = await open(server, prior, hear).catch(error => {
      if (!prior || error.code === 'REQUEST_TIMEOUT') {
        throw error;
      }
      // It may have been updated since, and speak another protocol now.
      return open(server, null, hear);
    });
    const {client, pid} = opened;
    if (entry.state !== 'starting') {
      // Turned off while it was starting.
      await client.close();
      return;
    }
    rememberDiscovery(server, client);
    said = '';
    client.onclose = () => {
      if (entry.client === client) {
        change(entry, {state: 'failed', problem: explain(new Error('it closed the connection'), server, said), tools: {}, tokens: 0, client: null, pid: null});
      }
    };
    change(entry, {state: 'on', client, pid, ...describeTools(entry, opened.tools)});
  } catch (error) {
    if (entry.state === 'starting') {
      change(entry, {state: 'failed', problem: explain(error, server, said)});
    }
  }
}

// Starts your own servers, and those of the project you have agreed to.
export async function startServers() {
  for (const server of readServers()) {
    running.set(server.name, blank(server, mayRun(server)));
  }
  const entries = [...running.values()];
  await Promise.all(entries.map(entry => (entry.state === 'starting' ? connect(entry) : change(entry, {}))));
}

// Starts one server by name. The files are read again, so an entry can be
// fixed without starting over. One from the project needs the fingerprint of
// what the user agreed to, so that nothing else can run in its place.
export async function startServer(name, {fingerprint = null, always = false} = {}) {
  const server = readServers().find(server => server.name === name);
  if (!server) {
    throw new Error(`There is no MCP server called ${name}.`);
  }
  if (!server.problem && !isApproved(server) && fingerprint !== server.fingerprint) {
    throw new Error(fingerprint ? `${name} changed in ${server.file} just now, so it was not started. Look at it again.` : `${name} has not been agreed to yet.`);
  }
  await disconnect(running.get(name));
  const entry = blank(server, 'failed');
  running.set(name, entry);
  if (server.problem) {
    change(entry, {});
    return;
  }
  if (always) {
    approve(server);
  }
  await connect(entry);
}

async function disconnect(entry) {
  const client = entry?.client;
  if (client) {
    entry.client = null;
    await client.close().catch(() => {});
    // Only now is its program gone. Until then the exit below can end it.
    entry.pid = null;
  }
}

// Ends a server. One from the project will wait for a yes again next time.
export async function stopServer(name) {
  const entry = running.get(name);
  if (!entry) {
    throw new Error(`There is no MCP server called ${name}.`);
  }
  if (entry.server.from === 'project' && entry.server.fingerprint) {
    takeBackApproval(entry.server);
  }
  change(entry, {state: 'off', problem: null, tools: {}, tokens: 0});
  await disconnect(entry);
}

export async function closeServers() {
  await Promise.all(
    [...running.values()].map(async entry => {
      entry.state = 'off';
      await disconnect(entry);
    })
  );
  running.clear();
}

// A program that has not stopped by the time JOEBOT leaves is ended.
process.on('exit', () => {
  for (const {pid} of running.values()) {
    try {
      if (pid) {
        process.kill(pid, 'SIGKILL');
      }
    } catch {
      // It has already ended.
    }
  }
});
