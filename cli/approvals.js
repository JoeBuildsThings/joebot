// Session approvals: which tool calls may skip the approval card after the
// user picks "yes, for this session". Keys are deliberately narrow.
const CHAINING = /[;&|`<>\n]|\$\(/;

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

  if (tool === 'write_file') {
    const target = String(args.path || '').trim();
    return target ? `write_file:${target}` : null;
  }

  if (tool === 'save_skill' || tool === 'use_composio') {
    return null;
  }

  return tool || null;
}

export function decisionsFor(key) {
  return key ? ['once', 'session', 'deny'] : ['once', 'deny'];
}
