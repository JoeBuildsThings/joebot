// The /mcp command, and the card a project's server has to pass first.
import models from '../server/config/models.js';
import {isApproved, ownFile, readServers} from '../server/mcp/config.js';
import {listServers, startServer, stopServer} from '../server/mcp/index.js';
import {count} from './describe.js';
import {shortPath} from './sessions.js';

const tokens = n => `about ${n >= 1000 ? `${(n / 1000).toFixed(1)}k` : n} tokens`;

function describeServer({name, state, problem, count: tools, tokens: cost}) {
  switch (state) {
    case 'on':
      return `on, ${count(tools, 'tool')}, ${tokens(cost)} a message`;
    case 'starting':
      return 'starting';
    case 'waiting':
      return `not started, because this folder asks for it: /mcp start ${name}`;
    case 'off':
      return `off: /mcp start ${name}`;
    default:
      return `did not start. ${problem}`;
  }
}

function listText() {
  const list = listServers();
  const where = `Yours are listed in ${shortPath(ownFile())}, and a project can list its own in .mcp.json.`;
  if (!list.length) {
    return `No MCP servers yet. ${where} docs/mcp.md shows how.`;
  }
  const width = Math.max(...list.map(server => server.name.length)) + 1;
  return `${list.map(server => `${server.name.padEnd(width)} ${describeServer(server)}`).join('\n')}\n\n${where} Turn one off with /mcp stop and its name.`;
}

const quoted = word => (/^[\w@%+=:,./\\-]+$/.test(word) ? word : JSON.stringify(word));

// What the user sees before a project's server may run: the whole command, and
// everything it is given, as the file has it. Values from the environment are
// named and not shown.
export function startRequest(server) {
  const given = Object.entries({...server.written.env, ...server.written.headers}).map(([name, value]) => `${name}=${value}`);
  return {
    tool: 'start_mcp_server',
    arguments: {name: server.name, file: shortPath(server.file), lines: [server.url ?? [server.command, ...server.args].map(quoted).join(' '), ...given]}
  };
}

// Returns what to say. confirm shows a card and returns once, session or deny.
export async function mcpCommand(arg, {confirm, onStart} = {}) {
  const [, action = '', name = ''] = arg.trim().match(/^(\S*)\s*(.*)$/);
  if (!action) {
    return listText();
  }
  if (!['start', 'stop'].includes(action.toLowerCase()) || !name) {
    return 'Use /mcp to list the servers, /mcp start and a name to start one, or /mcp stop and a name.';
  }
  if (action.toLowerCase() === 'stop') {
    await stopServer(name);
    return `${name} is off.`;
  }
  const server = readServers().find(server => server.name === name);
  if (!server) {
    return `There is no MCP server called ${name}. /mcp lists them.`;
  }
  let always = false;
  if (!server.problem && !isApproved(server)) {
    const decision = await confirm(startRequest(server));
    if (decision === 'deny') {
      return `${name} was not started.`;
    }
    always = decision === 'session';
  }
  onStart?.(name);
  await startServer(name, {fingerprint: server.fingerprint, always});
  const {state, problem, count: tools, tokens: cost} = listServers().find(server => server.name === name);
  return state === 'on' ? `${name} is on, with ${count(tools, 'tool')}. ${costNote({name, tokens: cost}) || ''}`.trim() : `${name} did not start. ${problem}`;
}

// Every tool is described to the model in every message, so a big server is
// worth a warning.
export function costNote({name, tokens: cost}) {
  return cost > models.all[0].inputTokens * 0.1
    ? `${name} adds ${tokens(cost)} to every message. To offer fewer tools, name the ones you need under "tools" in its entry.`
    : null;
}
