import {spawn, spawnSync} from 'child_process';
import os from 'os';
import path from 'path';
import {projectRoot, projectRootProblem, homeDir, shellPrivateRoots} from '../platform.js';

const isWindows = process.platform === 'win32';

const MAX_OUTPUT_CHARS = 8000;
const DEFAULT_TIMEOUT_MS = 30000;
// A command has ended when its shell exits. Output still in the pipe gets
// this long to arrive, so a background child holding the pipe cannot hang us.
const DRAIN_MS = 1000;
const KILL_AFTER_MS = 1000;
// A command started in the background is watched this long first, because one
// that cannot start usually says so at once.
const FIRST_LOOK_MS = 2500;
const MAX_WAIT_S = 120;

function timeoutMs() {
  const value = Number(process.env.JOEBOT_COMMAND_TIMEOUT_MS);
  return Number.isFinite(value) && value > 0 ? Math.min(value, 2147483647) : DEFAULT_TIMEOUT_MS;
}

// A speed bump, not a sandbox: quoting can always get past a pattern. The
// real defenses are the approval card, exact session approvals and the
// scrubbed child environment. Command words match only in command position.
const AT_COMMAND = '(?:^|[;&|(]\\s*|\\bsudo\\s+)';

const BLOCKED_PATTERNS = [
  /rm\s+-rf\s+\//,
  /rm\s+-rf\s+~/,
  new RegExp(AT_COMMAND + 'dd\\s[^;&|]*\\bof='),
  /mkfs/,
  /:\(\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;/,
  /\bdel\s+\/[a-z]/i,
  /\brmdir\s+\/s/i,
  /\brd\s+\/s/i,
  /Remove-Item[^\n]*-Recurse/i,
  /\bformat\s+[a-z]:/i,
  /\breg\s+delete/i,
  /\bdiskpart\b/i,
  // A dotenv file, but not process.env in code, .env.example or .env.d.ts.
  /(?<!process|meta|Bun)\.env(?!\.(?:example|sample|template|dist|d\.ts)\b)(?:\.[\w\u002d]+)*(?!\w)/,
  /GROQ_API_KEY/,
  /OPENROUTER_API_KEY/,
  /GEMINI_API_KEY/,
  new RegExp(AT_COMMAND + '(shutdown|reboot|poweroff|passwd)\\b')
];


// Names that usually hold credentials. The child shell never sees them, so
// commands like env or printenv cannot leak keys into the model context.
const SECRET_NAME = new RegExp(
  [
    'api_?key',
    '(^|_)key(_|$)',
    '(^|_)pat(_|$)',
    '(^|_)dsn(_|$)',
    'token',
    'secret',
    'passw(or)?d',
    'passphrase',
    '_pwd$',
    'credential',
    '^auth',
    '_auth$',
    'conn(ection)?_?str(ing)?',
    '(^|_)(database|db|pg|postgres(ql)?|mysql|mariadb|mongo(db)?|redis|amqp|rabbitmq)_(url|uri)$'
  ].join('|'),
  'i'
);

// Values that are credentials whatever the variable is called: a URL with a
// password in it, or the known prefixes of common access tokens.
const SECRET_VALUE = [
  /[a-z][a-z0-9+.-]*:\/\/[^\s/?#@]*:[^\s/?#@]+@/i,
  /(^|[^A-Za-z0-9])(sk-[\w-]{16,}|gsk_\w{20,}|tvly-[\w-]{16,}|AIza[\w-]{30,}|gh[a-z]_[A-Za-z0-9]{20,}|github_pat_\w{16,}|A(KIA|SIA)[0-9A-Z]{16}|xox[a-z]-[\w-]{10,})/
];
const KEEP = new Set(['SSH_AUTH_SOCK', 'GPG_AGENT_INFO']);

export function holdsSecret(text) {
  return SECRET_VALUE.some(pattern => pattern.test(String(text)));
}

export function childEnv(source = process.env) {
  const env = {};

  for (const [name, value] of Object.entries(source)) {
    const secret = SECRET_NAME.test(name) || holdsSecret(value);
    if (KEEP.has(name) || !secret) {
      env[name] = value;
    }
  }

  return env;
}

function isBlocked(command) {
  return BLOCKED_PATTERNS.some(pattern => pattern.test(command));
}

function within(root, target) {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

// Heuristic: flags ~ or absolute path tokens that land in the home folder or
// a private root but outside the project. System paths like /usr stay fine.
export function touchesOutsideProject(
  command,
  {project = projectRoot, home = homeDir, privateRoots = shellPrivateRoots} = {}
) {
  const drives = command.match(/\b[a-zA-Z]:[\\/][^\s"']*/g) || [];
  const base = project.toLowerCase().split('\\').join('/');
  if (drives.some(item => !item.toLowerCase().split('\\').join('/').startsWith(base))) {
    return true;
  }
  const tokens = command.match(/(?<=^|[\s'"=(:])(~(?=\/|$|[\s'"])|\/)[^\s'"`;|&<>()]*/g) || [];
  return tokens.some(token => {
    const target = path.resolve(token.startsWith('~') ? path.join(home, token.slice(1)) : token);
    if (within(project, target)) {
      return false;
    }
    return within(home, target) || privateRoots.some(root => within(root, target));
  });
}

// Keeps the start and end of a stream without holding all of it: the first
// error is often at the top and the summary at the bottom.
function collector(limit) {
  const half = Math.floor(limit / 2);
  let head = '';
  let tail = '';
  let total = 0;

  return {
    add(chunk) {
      total += chunk.length;
      const room = half - head.length;
      if (room > 0) {
        head += chunk.slice(0, room);
        chunk = chunk.slice(room);
      }
      tail = (tail + chunk).slice(-half);
    },
    get truncated() {
      return total > head.length + tail.length;
    },
    text() {
      const cut = total - head.length - tail.length;
      return cut > 0 ? `${head}\n[cut ${cut} of ${total} chars from the middle]\n${tail}` : head + tail;
    }
  };
}

// Commands still running, so quitting JOEBOT does not leave them behind.
const running = new Set();
process.on('exit', () => {
  for (const child of running) {
    killTree(child, 'SIGKILL');
  }
});

// Ends the command and everything it started. Killing only the shell left
// its children running and holding the output pipe open.
function killTree(child, signal) {
  if (!child.pid) {
    return;
  }
  if (isWindows) {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], {stdio: 'ignore', windowsHide: true});
    return;
  }
  try {
    process.kill(-child.pid, signal);
  } catch {
    // The whole group has already ended.
  }
}

function checkAllowed(command) {
  if (typeof command !== 'string' || !command.trim()) {
    throw new Error('No command was given.');
  }
  if (projectRootProblem) {
    throw new Error(projectRootProblem);
  }
  if (isBlocked(command)) {
    throw new Error('That command is blocked because it can damage the system or expose secrets.');
  }
  if (touchesOutsideProject(command)) {
    throw new Error('That command points at a path outside the project folder, so it did not run. Confirm with the user before working outside the project.');
  }
}

// Starts a command and collects what it prints. result is set and ended
// resolves once it is over.
function start(command) {
  const child = spawn(
    isWindows ? 'cmd.exe' : 'sh',
    isWindows ? ['/d', '/s', '/c', '"' + command + '"'] : ['-c', command],
    {
      cwd: projectRoot,
      env: childEnv(),
      // No input: a command that asks a question gets end of file at once
      // instead of waiting for an answer nobody can type.
      stdio: ['ignore', 'pipe', 'pipe'],
      // Its own process group, so killTree can reach its children.
      detached: !isWindows,
      windowsHide: true,
      windowsVerbatimArguments: isWindows
    }
  );
  running.add(child);

  const job = {command, child, started: Date.now(), stdout: collector(MAX_OUTPUT_CHARS), stderr: collector(MAX_OUTPUT_CHARS), result: null};
  child.stdout.setEncoding('utf8').on('data', chunk => job.stdout.add(chunk));
  child.stderr.setEncoding('utf8').on('data', chunk => job.stderr.add(chunk));
  job.ended = new Promise(resolve => {
    let drain = null;
    const finish = result => {
      clearTimeout(drain);
      if (!job.result) {
        job.result = result;
        child.stdout.destroy();
        child.stderr.destroy();
        resolve();
      }
    };
    const report = (code, killedBy) =>
      // For a signal, the code a shell would report.
      finish(killedBy ? {exitCode: 128 + (os.constants.signals[killedBy] || 0), signal: killedBy, success: false} : {exitCode: code, success: code === 0});
    child.on('error', error => {
      running.delete(child);
      finish({problem: `The command could not start: ${error.message}`});
    });
    child.on('exit', (code, killedBy) => {
      running.delete(child);
      drain = setTimeout(() => report(code, killedBy), DRAIN_MS);
    });
    child.on('close', report);
  });
  return job;
}

function end(job) {
  job.stopped = true;
  killTree(job.child, 'SIGTERM');
  if (!isWindows) {
    setTimeout(() => killTree(job.child, 'SIGKILL'), KILL_AFTER_MS).unref();
  }
}

// What a command printed since the last look.
function takeOutput(job) {
  const output = {stdout: job.stdout.text(), stderr: job.stderr.text(), truncated: job.stdout.truncated || job.stderr.truncated};
  job.stdout = collector(MAX_OUTPUT_CHARS);
  job.stderr = collector(MAX_OUTPUT_CHARS);
  return output;
}

// Waits for the command to end, but no longer than ms. Throws when the user
// stops the reply.
async function waitFor(job, ms, signal) {
  if (signal?.aborted) {
    throw new Error('Command stopped by the user.');
  }
  let timer;
  let stop;
  try {
    await Promise.race([
      job.ended,
      new Promise(resolve => (timer = setTimeout(resolve, ms))),
      new Promise((resolve, reject) => {
        stop = () => reject(new Error('Command stopped by the user.'));
        signal?.addEventListener('abort', stop, {once: true});
      })
    ]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

// Commands that carry on while the chat does, by the id the model uses. They
// end with JOEBOT, like every command.
const background = new Map();
const endWatchers = new Set();
let lastId = 0;

function moveToBackground(job) {
  job.id = ++lastId;
  background.set(job.id, job);
  job.ended.then(() => {
    // told is true when someone was waiting for this end, or caused it.
    const told = Boolean(job.stopped || job.waiting);
    for (const watcher of endWatchers) {
      watcher({id: job.id, command: job.command, told, ...job.result});
    }
  });
  return job.id;
}

// Calls watcher when a background command ends. Returns how to stop that.
export function onCommandEnd(watcher) {
  endWatchers.add(watcher);
  return () => endWatchers.delete(watcher);
}

export function listCommands() {
  return [...background.values()].map(({id, command, started, result}) => ({id, command, seconds: Math.round((Date.now() - started) / 1000), running: !result}));
}

// Runs a command and returns how it went. One that takes longer than the
// limit is not cut off: it moves to the background, where checkCommand finds
// it. With background true it goes there after a first look.
export async function runCommand(command, {signal, background: apart = false} = {}) {
  checkAllowed(command);
  if (signal?.aborted) {
    throw new Error('Command stopped by the user.');
  }
  const limit = apart ? FIRST_LOOK_MS : timeoutMs();
  const job = start(command);
  try {
    await waitFor(job, limit, signal);
  } catch (error) {
    end(job);
    throw error;
  }
  if (job.result?.problem) {
    throw new Error(job.result.problem);
  }
  if (job.result) {
    return {...takeOutput(job), ...job.result};
  }
  const id = moveToBackground(job);
  const note = apart
    ? `Running in the background. Call check_command with id ${id} to see what it prints next, or with stop true to end it.`
    : `Still running after ${Math.round(limit / 100) / 10} seconds, so it carries on in the background. Call check_command with id ${id} and wait_seconds to see how it ends.`;
  return {id, running: true, ...takeOutput(job), note};
}

export async function checkCommand({id, wait_seconds: wait = 0, stop = false}, {signal} = {}) {
  const job = background.get(Number(id));
  if (!job) {
    const ids = [...background.keys()];
    throw new Error(ids.length ? `No command has the id ${id}. In the background now: ${ids.join(', ')}.` : 'No command is in the background now.');
  }
  if (stop === true && !job.result) {
    end(job);
    await waitFor(job, KILL_AFTER_MS + 2 * DRAIN_MS);
  } else if (!job.result) {
    job.waiting = true;
    try {
      await waitFor(job, Math.min(MAX_WAIT_S, Math.max(0, Number(wait) || 0)) * 1000, signal);
    } finally {
      job.waiting = false;
    }
  }
  const {command, result} = job;
  if (result) {
    // Its end has been told now, so it leaves the list.
    background.delete(job.id);
  }
  return {id: job.id, command, running: !result, ...takeOutput(job), ...result};
}
