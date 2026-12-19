import {execFile} from 'child_process';
import path from 'path';
import {projectRoot, projectRootProblem, homeDir, shellPrivateRoots} from '../platform.js';

const isWindows = process.platform === 'win32';

const MAX_OUTPUT_CHARS = 8000;
const TIMEOUT_MS = 30000;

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
  /\.env\b/,
  /GROQ_API_KEY/,
  /OPENROUTER_API_KEY/,
  /GEMINI_API_KEY/,
  new RegExp(AT_COMMAND + '(shutdown|reboot|poweroff|passwd)\\b')
];


// Names that usually hold credentials. The child shell never sees them, so
// commands like env or printenv cannot leak keys into the model context.
const SECRET_NAME = /(api_?key|_key$|token|secret|passw(or)?d|credential|^auth|_auth$)/i;
const KEEP = new Set(['SSH_AUTH_SOCK', 'GPG_AGENT_INFO']);

export function childEnv(source = process.env) {
  const env = {};

  for (const [name, value] of Object.entries(source)) {
    if (KEEP.has(name) || !SECRET_NAME.test(name)) {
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

export function runCommand(command, signal) {
  return new Promise((resolve, reject) => {
    if (typeof command !== 'string' || !command.trim()) {
      reject(new Error('No command was given.'));
      return;
    }

    if (projectRootProblem) {
      reject(new Error(projectRootProblem));
      return;
    }

    if (isBlocked(command)) {
      reject(new Error('That command is blocked because it can damage the system or expose secrets.'));
      return;
    }

    if (touchesOutsideProject(command)) {
      reject(
        new Error(
          'That command points at a path outside the project folder, so it did not run. Confirm with Joe before working outside the project.'
        )
      );
      return;
    }

    execFile(
      isWindows ? 'cmd.exe' : 'sh',
      isWindows ? ['/d', '/s', '/c', '"' + command + '"'] : ['-c', command],
      {
        cwd: projectRoot,
        env: childEnv(),
        ...(signal ? {signal} : {}),
        windowsVerbatimArguments: isWindows,
        timeout: TIMEOUT_MS,
        maxBuffer: MAX_OUTPUT_CHARS * 4
      },
      (error, stdout, stderr) => {
        const output = {
          stdout: String(stdout || '').slice(0, MAX_OUTPUT_CHARS),
          stderr: String(stderr || '').slice(0, MAX_OUTPUT_CHARS),
          truncated:
            String(stdout || '').length > MAX_OUTPUT_CHARS ||
            String(stderr || '').length > MAX_OUTPUT_CHARS
        };

        if (error && error.name === 'AbortError') {
          reject(new Error('Command stopped by the user.'));
          return;
        }

        if (error && error.killed) {
          reject(new Error(`The command was stopped after ${Math.round(TIMEOUT_MS / 1000)} seconds without finishing.`));
          return;
        }

        if (error && typeof error.code === 'number' && error.code !== 0) {
          resolve({...output, exitCode: error.code, success: false});
          return;
        }

        resolve({...output, exitCode: 0, success: true});
      }
    );
  });
}
