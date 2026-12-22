import {promises as fs, constants} from 'fs';
import path from 'path';
import {projectRoot, projectRootProblem, homeDir, storageLink} from '../platform.js';

const PROJECT_ROOT = projectRoot;
const HOME = homeDir;

const BLOCKED_NAMES = ['.env', '.git', '.ssh', 'node_modules', '.git-credentials'];

let allowedRootsPromise = null;

async function getAllowedRoots() {
  if (allowedRootsPromise) {
    return allowedRootsPromise;
  }

  allowedRootsPromise = (async () => {
    // Targets are compared as real paths, so the root must be one too, or a
    // Windows short name (RUNNER~1) or symlinked folder refuses its own files.
    const roots = projectRootProblem ? [] : [await realProjectRoot()];

    if (storageLink) {
      try {
        roots.push(await fs.realpath(storageLink));
      } catch {
        // termux-setup-storage has not run yet, project root only.
      }
    }

    return roots;
  })();

  return allowedRootsPromise;
}

let realRootPromise = null;

export function realProjectRoot() {
  realRootPromise ||= fs.realpath(PROJECT_ROOT).catch(() => PROJECT_ROOT);
  return realRootPromise;
}

function isWithin(root, target) {
  const relative = path.relative(root, target);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

async function realpathLoose(target) {
  let current = target;
  const rest = [];
  for (;;) {
    try {
      const real = await fs.realpath(current);
      return path.join(real, ...rest);
    } catch {
      const stat = await fs.lstat(current).catch(() => null);
      if (stat?.isSymbolicLink()) {
        throw new Error('That path goes through a broken symlink, which is not allowed.');
      }
      const parent = path.dirname(current);
      if (parent === current) {
        return target;
      }
      rest.unshift(path.basename(current));
      current = parent;
    }
  }
}

export async function resolveSafePath(inputPath) {
  const expanded = inputPath.startsWith('~')
    ? path.join(HOME, inputPath.slice(1))
    : inputPath;

  const base = path.isAbsolute(expanded) ? expanded : path.resolve(PROJECT_ROOT, expanded);

  const resolved = await realpathLoose(path.resolve(base));

  const allowedRoots = await getAllowedRoots();
  const withinAllowedRoot = allowedRoots.some(root => isWithin(root, resolved));

  if (!withinAllowedRoot) {
    throw new Error(projectRootProblem || 'That path is outside the allowed folders: the project folder, plus phone storage on Termux.');
  }

  const segments = resolved.split(path.sep);
  const hitsBlocked = segments.some(
    segment => BLOCKED_NAMES.includes(segment) || /^\.env(\..+)?$/i.test(segment)
  );

  if (hitsBlocked) {
    throw new Error('That path is blocked because it can hold secrets, like .env, .git or .ssh.');
  }

  return resolved;
}

const MAX_READ_LINES = 150;
export const MAX_TEXT_BYTES = 2 * 1024 * 1024;

// Reading whole huge or binary files can stall a 4 GB machine for nothing.
export async function readTextFile(target, maxBytes = MAX_TEXT_BYTES) {
  const stat = await fs.stat(target);
  if (stat.size > maxBytes) {
    throw new Error(`File is ${Math.round(stat.size / 1048576)} MB, over the ${Math.round(maxBytes / 1048576)} MB text limit.`);
  }
  const buffer = await fs.readFile(target);
  if (buffer.subarray(0, 8192).includes(0)) {
    throw new Error('That file is binary, so it cannot be read as text.');
  }
  return buffer.toString('utf8');
}

// The most characters of one read_file result, as JSON, that enter history.
// read_file ends its page early to stay inside this, because cutting the
// result later dropped lines the header still claimed were there.
export const READ_RESULT_CHARS = 8000;
// Room for the header, the closing note and the other result fields.
const READ_OVERHEAD_CHARS = 600;

// Length of text once it is inside a JSON string, without the quotes.
function jsonLength(text) {
  return JSON.stringify(text).length - 2;
}

// The longest start of text whose JSON form fits in room characters.
function fitJson(text, room) {
  let low = 0;
  let high = text.length;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (jsonLength(text.slice(0, middle)) <= room) {
      low = middle;
    } else {
      high = middle - 1;
    }
  }
  // Never split a surrogate pair.
  const last = text.charCodeAt(low - 1);
  return text.slice(0, last >= 0xd800 && last <= 0xdbff ? low - 1 : low);
}

export async function readFile(inputPath, startLine = 1, endLine) {
  const target = await resolveSafePath(inputPath);
  const text = await readTextFile(target);
  const all = text.split('\n');
  const total = all.length;
  const from = Math.min(total, Math.max(1, Math.floor(Number(startLine)) || 1));
  const last = Math.min(total, Number(endLine) || total, from + MAX_READ_LINES);
  const room = Math.max(1000, READ_RESULT_CHARS - READ_OVERHEAD_CHARS - jsonLength(String(inputPath)));

  const rows = [];
  let used = 0;
  let to = from - 1;
  let cutNote = '';

  while (to < last) {
    const row = `${to + 1}: ${all[to]}`;
    const size = jsonLength(row) + 2;

    if (used + size > room) {
      if (rows.length) {
        break;
      }
      // One line is longer than a whole page: show its start and say so.
      const part = fitJson(row, room);
      const shown = part.length - `${to + 1}: `.length;
      rows.push(part);
      cutNote = `[Line ${to + 1} is too long to show in full: the first ${shown} of ${all[to].length} characters are below. Do not rewrite this file from this read.]\n`;
      to++;
      break;
    }

    rows.push(row);
    used += size;
    to++;
  }

  // Say up front whether this is the whole file: a note only at the end was
  // skimmed past and files were summarized from their first page.
  const header =
    to < total
      ? `[Lines ${from} to ${to} of ${total}. More lines remain: call read_file with start_line ${to + 1} before summarizing the whole file.]\n`
      : `[Lines ${from} to ${to} of ${total}, the end of the file.]\n`;
  const more = to < total ? `\n[More lines remain from ${to + 1}.]` : '';

  return {
    path: inputPath,
    content: header + cutNote + rows.join('\n') + more,
    totalLines: total,
    // True only when this one result holds the entire file.
    complete: from === 1 && to >= total && !cutNote
  };
}

export async function writeFile(inputPath, content) {
  const target = await resolveSafePath(inputPath);
  await fs.mkdir(path.dirname(target), {recursive: true});
  // O_NOFOLLOW refuses a symlink swapped in after the check above.
  const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW || 0);
  const handle = await fs.open(target, flags, 0o644).catch(error => {
    throw error.code === 'ELOOP' ? new Error('That path is a symlink, and JOEBOT does not write through symlinks.') : error;
  });
  try {
    await handle.writeFile(content, 'utf8');
  } finally {
    await handle.close();
  }
  return {path: inputPath, bytesWritten: Buffer.byteLength(content, 'utf8')};
}

export async function listFiles(inputPath = '.') {
  const target = await resolveSafePath(inputPath);
  const entries = await fs.readdir(target, {withFileTypes: true});

  return entries
    .filter(entry => entry.name !== 'node_modules' && !entry.name.startsWith('.'))
    .map(entry => ({
      name: entry.name,
      type: entry.isDirectory() ? 'directory' : 'file'
    }));
}
