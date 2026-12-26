// What can be typed and pressed in the terminal, as /help lists it.
export const COMMANDS = [
  ['/help', 'Show commands and keys'],
  ['/model', 'List or reorder models'],
  ['/plan', 'Plan first, change nothing: /plan add dark mode'],
  ['/go', 'Carry out the plan'],
  ['/undo', 'Put back the files changed last'],
  ['/review', 'Look for bugs in uncommitted changes'],
  ['/usage', 'Show free requests left today'],
  ['/status', 'Show model and context size'],
  ['/running', 'Commands in the background: /running stop 1'],
  ['/chats', 'List recent chats and their numbers'],
  ['/resume', 'Reopen a chat: /resume, or /resume 10012'],
  ['/new', 'Start a new chat'],
  ['/tools', 'List tools and approvals'],
  ['/mcp', 'MCP servers: /mcp start name, /mcp stop name'],
  ['/permissions', 'List session approvals'],
  ['/revoke', 'Clear session approvals'],
  ['/memory', 'What it remembers: /memory forget 1'],
  ['/skills', 'List installed skills'],
  ['/doctor', 'Check setup and keys'],
  ['/clear', 'Clear screen, start fresh'],
  ['/exit', 'Quit JOEBOT']
];

// Every key is on a normal keyboard and on the Termux extra keys row
// (ESC, CTRL, TAB, arrows, HOME, END). Nothing needs a function key.
export const KEYS = [
  ['Enter', 'Send'],
  ['\\ then Enter', 'Start a new line. Alt+Enter does too'],
  ['Esc', 'Stop the reply, or clear the line'],
  ['Ctrl+C', 'Cancel; press twice to quit'],
  ['Up, Down', 'Move between lines, browse history or the / menu'],
  ['Tab', 'Complete a / command'],
  ['Home, End', 'Jump to line start or end'],
  ['Ctrl+A, E', 'Jump to line start or end'],
  ['Ctrl+U', 'Clear the line'],
  ['y, a, n', 'Approve once, for the session, or deny'],
  ['d', 'Show the full command or file']
];
