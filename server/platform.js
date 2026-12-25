import fs from 'fs';
import os from 'os';
import path from 'path';

export const isWindows = process.platform === 'win32';
export const isTermux =
  Boolean(process.env.TERMUX_VERSION) ||
  String(process.env.PREFIX || '').includes('com.termux');
export const platformName = isTermux
  ? 'Android'
  : isWindows
    ? 'Windows'
    : process.platform === 'darwin'
      ? 'macOS'
      : 'Linux';
export const shellName = isWindows ? 'cmd.exe' : 'sh';

// Terminal capabilities, detected once. Box drawing and braille need a UTF-8
// locale and a terminal font that has them; the Linux console and dumb
// terminals get plain ASCII. JOEBOT_ASCII=1 forces ASCII anywhere.
const term = String(process.env.TERM || '');
const locale = process.env.LC_ALL || process.env.LC_CTYPE || process.env.LANG || '';
export const dumbTerminal = term === 'dumb';
export const asciiOnly =
  Boolean(process.env.JOEBOT_ASCII) ||
  dumbTerminal ||
  term === 'linux' ||
  (!isTermux && !isWindows && process.platform !== 'darwin' && !/utf-?8/i.test(locale));

export const homeDir = os.homedir();

// What belongs to the person and not to one install: memory and MCP servers.
// JOEBOT_DATA_DIR lets tests use a scratch folder instead of the real one.
export const personalFolder = () => process.env.JOEBOT_DATA_DIR || path.join(homeDir, '.joebot');

// Phone storage exists only on Termux after termux-setup-storage.
export const storageLink = isTermux ? path.join(homeDir, 'storage', 'shared') : null;

// Paths the shell must not reach outside the project, besides the home folder.
export const shellPrivateRoots = isTermux ? ['/sdcard', '/storage', '/data/data'] : [];

export const fileToolScope = isTermux
  ? 'the project folder or the phone shared storage (~/storage/shared and subfolders like downloads, dcim, pictures)'
  : 'the project folder';

export const pathExample = isTermux ? 'a project relative path or ~/storage/downloads/file.txt' : 'a project relative path';

export function environmentBlock() {
  const lines = [
    'ENVIRONMENT',
    `Platform: ${platformName}`,
    `Shell for run_command: ${shellName}`,
    `Project folder: ${process.cwd()}`
  ];
  if (storageLink) {
    lines.push('Phone storage: ~/storage/shared and its subfolders such as downloads, dcim, pictures, music, movies');
  }
  if (projectRootProblem) {
    lines.push(`File and shell tools are off: ${projectRootProblem}`);
  }
  if (isWindows) {
    lines.push('Use Windows command syntax for run_command, such as dir and type, not ls and cat.');
  }
  return lines.join('\n');
}

// The folder JOEBOT was started in is the sandbox for file and shell tools.
// Home or the filesystem root would expose dotfiles and tokens, so those
// starting points disable the project root.
export const projectRoot = process.cwd();

// Compare real paths: a symlinked home (macOS /var vs /private/var) or a
// Windows short name (RUNNER~1) must not slip past the check.
function realDir(dir) {
  try {
    const real = fs.realpathSync.native(dir);
    return isWindows ? real.toLowerCase() : real;
  } catch {
    return isWindows ? dir.toLowerCase() : dir;
  }
}

const startedInHome = realDir(projectRoot) === realDir(os.homedir());

export const projectRootProblem =
  startedInHome || projectRoot === path.parse(projectRoot).root
    ? `JOEBOT was started in your ${startedInHome ? 'home folder' : 'filesystem root'}, so file and shell tools are off to protect your private files. Quit, cd into a project folder, and start JOEBOT there.`
    : null;
