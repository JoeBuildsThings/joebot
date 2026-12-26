import {mcpTools} from '../server/mcp/index.js';

// A card can open in the middle of a word or under a finger. A yes counts only
// after this long without a key, so that nobody approves what they did not read.
export const QUIET_MS = 500;

// Session approvals: which tool calls may skip the approval card after the
// user picks "yes, for this session". Keys are deliberately narrow.
const CHAINING = /[;&|`<>\n]|\$\(/;

function siteOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

export function sessionKey(request) {
  const tool = request?.tool;
  const args = request?.arguments || {};

  if (tool === 'run_command') {
    const raw = String(args.command || '').trim();
    const command = raw.replace(/[ \t]+/g, ' ');

    if (!command || CHAINING.test(raw)) {
      return null;
    }

    return `run_command:${command}`;
  }

  // Documentation is many pages, so a yes covers the site, and only that one.
  if (tool === 'read_page') {
    const site = siteOf(args.url);
    return site && `read_page:${site}`;
  }

  // Each write carries different content, and approving one says nothing
  // about the next, so these always show the card.
  if (['write_file', 'edit_file', 'save_skill', 'remember'].includes(tool)) {
    return null;
  }

  return tool || null;
}

export function decisionsFor(key) {
  return key ? ['once', 'session', 'deny'] : ['once', 'deny'];
}

// What the choices on a card say, in full and for a narrow screen. A yes for
// the session names what it covers.
export function labelsFor({tool, arguments: args = {}}) {
  const label = (session, short = 'Session') => ({once: 'Yes, this time', session, deny: 'No', short: {once: 'Yes', session: short, deny: 'No'}});
  if (tool === 'start_mcp_server') {
    return label('Yes, and whenever I work in this folder', 'Always here');
  }
  const mcp = mcpTools()[tool];
  const covered = tool === 'run_command' ? 'this exact command' : tool === 'read_page' ? `other pages on ${siteOf(args.url)}` : mcp ? `${mcp.label} of ${mcp.server}` : 'this tool';
  return label(`Yes, and ${covered} for the rest of this session`);
}
