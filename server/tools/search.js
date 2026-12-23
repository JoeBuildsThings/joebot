import {promises as fs} from 'fs';
import path from 'path';
import {Worker} from 'worker_threads';
import {resolveSafePath, realProjectRoot} from './filesystem.js';
import {globMatcher, projectFiles} from './files.js';

const MAX_RESULTS = 50;
const MAX_FOUND_FILES = 200;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_LINE_CHARS = 5000;
const SEARCH_TIMEOUT_MS = 15000;

// What to look through: a folder, or one file. Names are relative to it, and
// prefix turns them into project paths.
async function scope(inputPath, signal) {
  const target = await resolveSafePath(inputPath || '.');
  const isFile = (await fs.stat(target)).isFile();
  const directory = isFile ? path.dirname(target) : target;
  const files = isFile ? {names: [path.basename(target)], incomplete: false} : await projectFiles(directory, signal);
  const relative = path.relative(await realProjectRoot(), directory).split(path.sep).join('/');
  return {directory, ...files, prefix: relative ? `${relative}/` : ''};
}

function run(workerData, signal) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const worker = new Worker(new URL('./searchworker.js', import.meta.url), {workerData, execArgv: []});
    const finish = act => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
      worker.terminate();
      act();
    };
    const stop = () => finish(() => reject(new Error('Search stopped by the user.')));
    const timer = setTimeout(
      () => finish(() => reject(new Error(`The search took over ${SEARCH_TIMEOUT_MS / 1000} seconds and was stopped. Use a simpler pattern or a smaller folder.`))),
      SEARCH_TIMEOUT_MS
    );
    signal?.addEventListener('abort', stop, {once: true});
    worker.once('message', message => finish(() => resolve(message)));
    worker.once('error', error => finish(() => reject(new Error(`The search failed: ${error.message}`))));
  });
}

// Shares the room between files, so one file full of matches cannot hide the
// others.
function share(found, limit) {
  const kept = found.map(() => 0);
  let used = 0;
  for (let round = 0; used < limit; round++) {
    let took = false;
    for (let i = 0; i < found.length && used < limit; i++) {
      if (found[i].lines.length > round) {
        kept[i]++;
        used++;
        took = true;
      }
    }
    if (!took) {
      break;
    }
  }
  return found.map((item, i) => ({...item, lines: item.lines.slice(0, kept[i])}));
}

export async function searchCode(query, inputPath = '.', {regex = false, files = ''} = {}, signal) {
  if (typeof query !== 'string' || !query) {
    throw new Error('No search text was given.');
  }
  const source = regex ? query : query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  try {
    new RegExp(source, 'i');
  } catch (error) {
    throw new Error(`That is not a valid pattern: ${error.message}. Fix it, or leave regex out to search for the text as it is.`);
  }

  const {directory, names, prefix, incomplete} = await scope(inputPath, signal);
  const wanted = files ? names.filter(globMatcher(files)) : names;
  const {found, total} = await run(
    {directory, names: wanted, source, flags: 'i', perFile: MAX_RESULTS, maxBytes: MAX_FILE_BYTES, maxLine: MAX_LINE_CHARS},
    signal
  );
  const matches = share(found, MAX_RESULTS).flatMap(item => item.lines.map(({line, text}) => ({file: prefix + item.file, line, text})));

  const notes = [];
  if (total > matches.length) {
    notes.push(`Showing ${matches.length} of ${total} matching lines in ${found.length} files. Narrow it with path or files.`);
  }
  if (!total && !regex && /[|*\\^$[\]]/.test(query)) {
    notes.push('The query was searched as plain text. Set regex to true if it is a pattern.');
  }
  if (!total && !wanted.length) {
    notes.push('No files matched path and files, so nothing was searched.');
  }
  if (incomplete) {
    notes.push('The project is very large, so not every file was searched.');
  }
  return {query, matches, total, truncated: total > matches.length, ...(notes.length ? {note: notes.join(' ')} : {})};
}

export async function findFiles(pattern, inputPath = '.', signal) {
  if (typeof pattern !== 'string' || !pattern.trim()) {
    throw new Error('No file name pattern was given.');
  }
  const {names, prefix, incomplete} = await scope(inputPath, signal);
  const matches = globMatcher(pattern);
  // A pattern can be written from the project folder or from path.
  const found = names.filter(name => matches(name) || (prefix && matches(prefix + name))).map(name => prefix + name);
  return {
    pattern,
    files: found.slice(0, MAX_FOUND_FILES),
    total: found.length,
    ...(found.length > MAX_FOUND_FILES ? {note: `Showing the first ${MAX_FOUND_FILES} of ${found.length}. Use a narrower pattern.`} : {}),
    ...(!found.length ? {note: 'No file has a name like that. Ignored and generated folders are not searched unless path names them.'} : {}),
    ...(incomplete ? {incomplete: true} : {})
  };
}
