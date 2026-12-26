import {promises as fs, constants} from 'fs';
import path from 'path';
import {projectRoot, projectRootProblem, homeDir, storageLink} from '../platform.js';
import models from '../config/models.js';
import {holdsPrivateKey, mayHoldSecrets} from './secrets.js';
import {lastChange, record} from './undo.js';

const PROJECT_ROOT = projectRoot;
const HOME = homeDir;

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

  if (mayHoldSecrets(resolved)) {
    throw new Error('That path is blocked because it can hold secrets, like .env, a private key or .ssh, or is not part of the project, like .git and node_modules.');
  }

  return resolved;
}

const MAX_READ_LINES = 800;
export const MAX_TEXT_BYTES = 2 * 1024 * 1024;

// Reading whole huge or binary files can stall a 4 GB machine for nothing.
export async function readTextFile(target, maxBytes = MAX_TEXT_BYTES) {
  const stat = await fs.stat(target);
  // Reading a pipe or a device could wait forever.
  if (!stat.isFile()) {
    throw new Error(stat.isDirectory() ? 'That path is a folder. Use list_files.' : 'That is not a regular file, so it was not read.');
  }
  if (stat.size > maxBytes) {
    throw new Error(`File is ${Math.round(stat.size / 1048576)} MB, over the ${Math.round(maxBytes / 1048576)} MB text limit.`);
  }
  const buffer = await fs.readFile(target);
  if (buffer.subarray(0, 8192).includes(0)) {
    throw new Error('That file is binary, so it cannot be read as text.');
  }
  const text = buffer.toString('utf8');
  if (holdsPrivateKey(text)) {
    throw new Error('That file holds a private key, so it was not read.');
  }
  return text;
}

// The most characters of one read_file result, as JSON, that enter history:
// about an eighth of what one request may carry, so small local models still
// have room for the task.
// read_file ends its page early to stay inside this, because cutting the
// result later dropped lines the header still claimed were there.
export const READ_RESULT_CHARS = Math.round(Math.min(24000, Math.max(4000, Math.min(...models.all.map(item => item.inputTokens)) * 0.4)));
// Room for the header, the closing note and the other result fields.
const READ_OVERHEAD_CHARS = 600;

// Length of text once it is inside a JSON string, without the quotes.
export function jsonLength(text) {
  return JSON.stringify(text).length - 2;
}

// The longest start of text whose JSON form fits in room characters.
export function fitJson(text, room) {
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
  const last = Math.min(total, Number(endLine) || total, from + MAX_READ_LINES - 1);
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

// Files past this size are not replaced, because their old contents would
// be too big to keep for undo.
const MAX_CHANGE_BYTES = 20 * 1024 * 1024;

async function currentContents(target) {
  const stat = await fs.stat(target).catch(error => {
    if (error.code === 'ENOENT') {
      return null;
    }
    throw error;
  });
  if (!stat) {
    return null;
  }
  if (!stat.isFile()) {
    throw new Error('That path is a folder, not a file.');
  }
  if (stat.size > MAX_CHANGE_BYTES) {
    throw new Error(`That file is over ${MAX_CHANGE_BYTES / 1048576} MB, too big to change here.`);
  }
  return fs.readFile(target);
}

// A plan is a change that has not happened yet: the exact old and new
// contents. The approval card shows it and applyChange writes it, so what
// was approved is what gets written.
export async function planWrite(inputPath, content) {
  const target = await resolveSafePath(inputPath);
  return {shown: inputPath, target, before: await currentContents(target), after: Buffer.from(String(content), 'utf8')};
}

export async function planEdit(inputPath, oldText, newText, replaceAll = false) {
  const target = await resolveSafePath(inputPath);
  const before = await currentContents(target);
  if (!before) {
    throw new Error('That file does not exist. Use write_file to create it.');
  }
  if (!oldText) {
    throw new Error('old_text is empty. Give the exact text to replace, or use write_file for a whole file.');
  }
  const text = before.toString('utf8');
  if (before.subarray(0, 8192).includes(0) || !Buffer.from(text, 'utf8').equals(before)) {
    throw new Error('That file is not UTF 8 text, so editing it here would damage it.');
  }
  // Models write plain newlines. A file that uses Windows ones keeps them.
  const windows = text.includes('\r\n') && !/(^|[^\r])\n/.test(text);
  const fit = value => (windows ? String(value).replace(/\r?\n/g, '\r\n') : String(value));
  const parts = text.split(fit(oldText));
  const found = parts.length - 1;
  if (!found) {
    throw new Error('old_text was not found in the file, so nothing changed. Read the file again and copy the text exactly, with its spaces and without the line numbers.');
  }
  if (found > 1 && !replaceAll) {
    throw new Error(`old_text appears ${found} times, so nothing changed. Include more of the lines around it, or set replace_all to true.`);
  }
  return {shown: inputPath, target, before, after: Buffer.from(parts.join(fit(newText)), 'utf8')};
}

async function overwrite(target, buffer) {
  await fs.mkdir(path.dirname(target), {recursive: true});
  // O_NOFOLLOW refuses a symlink swapped in after the path was checked.
  const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | (constants.O_NOFOLLOW || 0);
  const handle = await fs.open(target, flags, 0o644).catch(error => {
    throw error.code === 'ELOOP' ? new Error('That path is a symlink, and JOEBOT does not write through symlinks.') : error;
  });
  try {
    await handle.writeFile(buffer);
  } finally {
    await handle.close();
  }
}

const same = (a, b) => (a && b ? a.equals(b) : a === b);

export async function applyChange(plan) {
  const target = await resolveSafePath(plan.shown);
  const now = await currentContents(target);
  if (target !== plan.target || !same(now, plan.before)) {
    throw new Error('That file changed on disk after this change was prepared, so nothing was written. Read it again first.');
  }
  if (same(plan.before, plan.after)) {
    return {path: plan.shown, status: 'The file already has exactly this content, so nothing was written.', bytesWritten: 0};
  }

  let forget = null;
  let undo = 'available';
  try {
    forget = record({project: await realProjectRoot(), target, shown: plan.shown, before: plan.before, after: plan.after});
  } catch (error) {
    undo = `not available: ${error.message}`;
  }
  try {
    await overwrite(target, plan.after);
  } catch (error) {
    // A file cut short by a full disk still needs its undo copy.
    if (same(await currentContents(target).catch(() => null), plan.before)) {
      forget?.();
    }
    throw error;
  }
  return {path: plan.shown, bytesWritten: plan.after.length, created: plan.before === null, undo};
}

export async function writeFile(inputPath, content) {
  return applyChange(await planWrite(inputPath, content));
}

export async function editFile(inputPath, oldText, newText, replaceAll) {
  return applyChange(await planEdit(inputPath, oldText, newText, replaceAll));
}

// Puts back every file changed for the newest message. If any of them was
// changed again since, nothing happens unless force is set, so work done by
// hand is never lost by surprise.
export async function undoLastChange({force = false} = {}) {
  const change = lastChange(await realProjectRoot());
  if (!change) {
    return {status: 'nothing'};
  }
  const conflicts = [];
  for (const file of change.files) {
    if ((await resolveSafePath(file.target)) !== file.target) {
      throw new Error(`${file.shown} is now a symlink, so it was not touched.`);
    }
    if (!change.matches(file, await currentContents(file.target))) {
      conflicts.push(file.shown);
    }
  }
  if (conflicts.length && !force) {
    return {status: 'conflict', files: conflicts};
  }
  for (const file of change.files) {
    if (file.before === null) {
      await fs.rm(file.target, {force: true});
    } else {
      await overwrite(file.target, file.before);
    }
  }
  change.forget();
  return {status: 'undone', files: change.files.map(file => ({path: file.shown, removed: file.before === null}))};
}

export async function listFiles(inputPath = '.') {
  const target = await resolveSafePath(inputPath);
  const entries = await fs.readdir(target, {withFileTypes: true});

  return entries
    .filter(entry => entry.name !== 'node_modules' && entry.name !== '.git')
    .map(entry => ({
      name: entry.name,
      type: entry.isDirectory() ? 'directory' : 'file'
    }));
}
