// Which MCP servers there are, and which of them may run.
//
//   ~/.joebot/mcp.json   yours, started in every folder
//   .mcp.json            the project's, the file other coding tools read too
//
// The second one arrives with the project, so a stranger may have written it,
// and each entry names a program to run. None of them starts until the user
// has seen what it is. That answer holds for exactly this entry in this
// folder, so a changed command is asked about again.
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {isLocalHost} from '../config/endpoint.js';
import {findProject} from '../ai/memory.js';
import {personalFolder, projectRoot, projectRootProblem} from '../platform.js';

const VARIABLE = /\$\{([A-Za-z_]\w*)(?::-([^}]*))?\}/g;
// What JOEBOT itself runs on. A project has no business asking for these.
const OWN_KEYS = /^(JOEBOT|OPENROUTER|TAVILY)_/i;

const isObject = value => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isTextList = value => Array.isArray(value) && value.every(item => typeof item === 'string');
const isTextMap = value => isObject(value) && Object.values(value).every(item => typeof item === 'string');

function shapeProblem({command, args, env, url, headers, tools, type}) {
  if (type === 'sse' || type === 'ws') {
    return `It uses the ${type} transport, which JOEBOT does not speak. Most such servers have an http address too.`;
  }
  if (typeof (url ?? command) !== 'string' || !(url ?? command).trim()) {
    return 'It needs a command or a url.';
  }
  for (const [name, value, fits, what] of [['args', args, isTextList, 'a list of texts'], ['tools', tools, isTextList, 'a list of names'], ['env', env, isTextMap, 'names with texts'], ['headers', headers, isTextMap, 'names with texts']]) {
    if (value !== undefined && !fits(value)) {
      return `Under ${name} there should be ${what}.`;
    }
  }
  return null;
}

function addressProblem(address) {
  try {
    const url = new URL(address);
    if (url.protocol === 'https:' || (url.protocol === 'http:' && isLocalHost(url.hostname))) {
      return null;
    }
    return 'Its address does not start with https, so anyone on the way could read what is sent.';
  } catch {
    return 'Its url is not a full web address.';
  }
}

function readServer(name, given, from, file) {
  const definition = isObject(given) ? given : {};
  const server = {name, from, file, folder: path.dirname(file), fingerprint: crypto.createHash('sha256').update(JSON.stringify(given)).digest('hex'), variables: [], problem: shapeProblem(definition), disabled: definition.disabled === true, tools: definition.tools || null};
  if (server.problem) {
    return server;
  }
  // As the file has it, for showing: ${NAME} is not filled in here.
  server.written = {env: definition.env || {}, headers: definition.headers || {}};
  const missing = [];
  const refused = [];
  const fill = text =>
    text.replace(VARIABLE, (whole, variable, fallback) => {
      if (from === 'project' && OWN_KEYS.test(variable)) {
        refused.push(variable);
        return '';
      }
      if (!server.variables.includes(variable)) {
        server.variables.push(variable);
      }
      const value = process.env[variable] ?? fallback;
      if (value === undefined) {
        missing.push(variable);
      }
      return value ?? '';
    });
  const fillMap = map => Object.fromEntries(Object.entries(map || {}).map(([key, value]) => [key, fill(value)]));

  if (definition.url !== undefined) {
    Object.assign(server, {url: fill(definition.url), headers: fillMap(definition.headers)});
    server.problem = addressProblem(server.url);
  } else {
    Object.assign(server, {command: fill(definition.command), args: (definition.args || []).map(fill), env: fillMap(definition.env)});
  }
  if (missing.length) {
    server.problem = `It needs ${missing.join(' and ')}, which is not set in your environment.`;
  }
  if (refused.length) {
    server.problem = `It asks for ${refused.join(' and ')}, a key JOEBOT keeps to itself.`;
  }
  return server;
}

function readList(file, from) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    return error.code === 'ENOENT' ? [] : [{name: path.basename(file), from, file, problem: `It could not be read: ${error.message}`}];
  }
  try {
    const servers = JSON.parse(text)?.mcpServers;
    return isObject(servers) ? Object.entries(servers).map(([name, given]) => readServer(name, given, from, file)) : [];
  } catch (error) {
    return [{name: path.basename(file), from, file, problem: `It is not valid JSON: ${error.message}`}];
  }
}

export const ownFile = () => path.join(personalFolder(), 'mcp.json');

// In the folder JOEBOT started in, or else at the top of its repository.
function projectFile() {
  return projectRootProblem ? null : [projectRoot, findProject()].map(folder => path.join(folder, '.mcp.json')).find(file => fs.existsSync(file));
}

export function readServers() {
  const mine = readList(ownFile(), 'you');
  const file = projectFile();
  const theirs = file ? readList(file, 'project').filter(server => !mine.some(({name}) => name === server.name)) : [];
  return [...mine, ...theirs];
}

// ---------- What is remembered about them ----------

const stateFile = () => path.join(personalFolder(), 'mcp_state.json');

function readState() {
  try {
    const {approved, discovered} = JSON.parse(fs.readFileSync(stateFile(), 'utf8'));
    return {approved: isObject(approved) ? approved : {}, discovered: isObject(discovered) ? discovered : {}};
  } catch {
    return {approved: {}, discovered: {}};
  }
}

function changeState(change) {
  const state = readState();
  change(state);
  const temp = `${stateFile()}.${process.pid}.tmp`;
  fs.mkdirSync(personalFolder(), {recursive: true});
  fs.writeFileSync(temp, JSON.stringify(state, null, 2), {mode: 0o600});
  fs.renameSync(temp, stateFile());
}

const approvalKey = ({folder, name}) => `${folder}\n${name}`;

export function isApproved(server) {
  return server.from === 'you' || readState().approved[approvalKey(server)] === server.fingerprint;
}

export function approve(server) {
  changeState(({approved}) => {
    approved[approvalKey(server)] = server.fingerprint;
  });
}

export function takeBackApproval(server) {
  changeState(({approved}) => {
    delete approved[approvalKey(server)];
  });
}

// How a server introduced itself, as the protocol package wants it back. It is
// asked anew after a month, in case it was updated to the newer protocol.
const MONTH_MS = 30 * 24 * 60 * 60 * 1000;

export function knownDiscovery(server) {
  const known = readState().discovered[server.fingerprint];
  return known && Date.now() - known.at < MONTH_MS ? known.prior : null;
}

export function rememberDiscovery(server, client) {
  const {supportedVersions, capabilities, resultType} = client.getDiscoverResult() || {};
  const prior = client.getProtocolEra() === 'legacy' ? {kind: 'legacy'} : {kind: 'modern', discover: {supportedVersions, capabilities, resultType}};
  if (JSON.stringify(knownDiscovery(server)) !== JSON.stringify(prior)) {
    changeState(({discovered}) => {
      discovered[server.fingerprint] = {at: Date.now(), prior};
    });
  }
}
