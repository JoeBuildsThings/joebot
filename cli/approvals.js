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

  // Each write carries different content, and approving one says nothing
  // about the next, so these always show the card.
  if (tool === 'write_file' || tool === 'edit_file' || tool === 'save_skill') {
    return null;
  }

  return tool || null;
}

export function decisionsFor(key) {
  return key ? ['once', 'session', 'deny'] : ['once', 'deny'];
}
