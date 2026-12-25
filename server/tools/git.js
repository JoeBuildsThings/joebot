// The one place that runs git. A folder from a stranger can bring its own git
// settings, and some of them name a program for git to start. Reading a
// project must never start one, because nobody was asked.
import {execFile} from 'child_process';

// The file monitor is a program. A remote can be one too, and git contacts it
// by itself when an object is missing, so no remote is allowed at all.
const OPTIONS = ['--no-optional-locks', '-c', 'core.fsmonitor=false'];
const NO_REMOTES = {GIT_ALLOW_PROTOCOL: 'none', GIT_NO_LAZY_FETCH: '1'};

// For git diff: no diff programs, and no look inside nested repositories,
// which have settings of their own.
export const DIFF_OPTIONS = ['--no-ext-diff', '--no-textconv', '--ignore-submodules=dirty', '--submodule=short'];

export function git(cwd, args, {signal, timeout = 20000} = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      [...OPTIONS, ...args],
      {cwd, env: {...process.env, ...NO_REMOTES}, maxBuffer: 64 * 1024 * 1024, timeout, windowsHide: true, signal},
      (error, stdout, stderr) => {
        if (!error) {
          resolve(stdout);
          return;
        }
        // Git's own last words, not the whole command that execFile reports.
        const reason = stderr.trim().split('\n').at(-1).replace(/^(fatal|error): /, '');
        if (reason) {
          error.message = `Git stopped: ${reason}`;
        }
        reject(error);
      }
    );
  });
}

// True when the folder's own settings start a program on its files, as a
// filter does each time git compares them. Filters from the user's own
// settings do not count.
export async function hasOwnFilters(cwd) {
  let listed;
  try {
    listed = await git(cwd, ['config', '--includes', '--show-scope', '--name-only', '-z', '--get-regexp', '^filter\\..*\\.(clean|process)$']);
  } catch (error) {
    // Git answers 1 when there are none. Anything else is not a clear no.
    if (error.code === 1) {
      return false;
    }
    throw error;
  }
  return listed.split('\0').some((item, index) => index % 2 === 0 && ['local', 'worktree'].includes(item));
}
