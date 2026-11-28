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

export function environmentBlock() {
  const lines = [
    'ENVIRONMENT',
    `Platform: ${platformName}`,
    `Shell for run_command: ${shellName}`,
    `Project folder: ${process.cwd()}`
  ];
  if (isTermux) {
    lines.push(
      'Phone storage: ~/storage/downloads, ~/storage/dcim, ~/storage/pictures, ~/storage/music, ~/storage/movies, ~/storage/shared'
    );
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
