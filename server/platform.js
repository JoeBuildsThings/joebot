import os from 'os';
import path from 'path';

export const isWindows = process.platform === 'win32';
export const isTermux =
  Boolean(process.env.TERMUX_VERSION) ||
  String(process.env.PREFIX || '').includes('com.termux');
export const platformName = isTermux
  ? 'Termux on Android'
  : isWindows
    ? 'Windows'
    : process.platform === 'darwin'
      ? 'macOS'
      : 'Linux';
export const shellName = isWindows ? 'cmd.exe' : 'sh';

export const homeDir = os.homedir();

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

export const projectRootProblem =
  projectRoot === os.homedir() || projectRoot === path.parse(projectRoot).root
    ? `JOEBOT was started in your ${projectRoot === os.homedir() ? 'home folder' : 'filesystem root'}, so file and shell tools are off to protect your private files. Quit, cd into a project folder, and start JOEBOT there.`
    : null;
