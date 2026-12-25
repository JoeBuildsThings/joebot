// Long term memory, kept on this machine as plain markdown the owner can read
// and edit. There are two lists: facts about the person, read everywhere, and
// facts about one project, read only when Joebot runs inside that project.
//
//   ~/.joebot/memory/MEMORY.md
//   ~/.joebot/projects/<project>/memory/MEMORY.md
//
// It lives in the home folder, so deleting or cloning Joebot again keeps it.
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {homeDir, isWindows, projectRoot, projectRootProblem} from '../platform.js';
import {holdsSecret} from '../tools/shell.js';

const MAX_FACT_CHARS = 500;
// Read into every request, so each list is capped. Older facts stay in the
// file and are only left out of the prompt.
const MAX_LIST_CHARS = 4000;

// JOEBOT_DATA_DIR lets tests use a scratch folder instead of the real one.
const base = () => process.env.JOEBOT_DATA_DIR || path.join(homeDir, '.joebot');
const oldFile = () =>
  path.join(process.env.JOEBOT_DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'data'), 'profile.json');

function realPath(target) {
  try {
    return fs.realpathSync.native(target);
  } catch {
    return path.resolve(target);
  }
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
      return '';
    }
    throw new Error(`Could not read ${file}: ${error.message}`);
  }
}

// A git worktree has a .git file that names the main repository. Git also
// keeps a pointer back, and both must agree, so a downloaded folder cannot
// claim to belong to another project and read its memory.
function mainRepository(gitFile) {
  const named = readText(gitFile).match(/^gitdir: (.+)/)?.[1].trim();
  if (!named) {
    return null;
  }
  const folder = path.resolve(path.dirname(gitFile), named);
  const common = readText(path.join(folder, 'commondir')).trim();
  const back = readText(path.join(folder, 'gitdir')).trim();
  if (!common || !back || realPath(path.resolve(folder, back)) !== realPath(gitFile)) {
    return null;
  }
  const shared = realPath(path.resolve(folder, common));
  return path.basename(shared) === '.git' ? path.dirname(shared) : shared;
}

// Every folder and worktree of one git repository shares one memory. Without
// git, the folder Joebot was started in is the project.
export function findProject(start = projectRoot, home = homeDir) {
  const from = realPath(start);
  const top = realPath(home);
  for (let dir = from; dir !== top && dir !== path.dirname(dir); dir = path.dirname(dir)) {
    const git = path.join(dir, '.git');
    const found = fs.statSync(git, {throwIfNoEntry: false});
    if (found) {
      return (found.isFile() && mainRepository(git)) || dir;
    }
  }
  return from;
}

// The name is for people, the code after it keeps two shops apart.
function projectKey(project) {
  const name = path.basename(project).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '_').slice(0, 40) || 'project';
  const code = crypto.createHash('sha256').update(isWindows ? project.toLowerCase() : project).digest('hex').slice(0, 10);
  return `${name}_${code}`;
}

// The lists that apply here. Started in the home folder there is no project.
function places(start = projectRoot) {
  const everywhere = {scope: 'everywhere', title: 'About you, in every project', file: path.join(base(), 'memory', 'MEMORY.md')};
  if (start === projectRoot && projectRootProblem) {
    return [everywhere];
  }
  const project = findProject(start);
  return [
    everywhere,
    {scope: 'project', title: `Only in ${project}`, file: path.join(base(), 'projects', projectKey(project), 'memory', 'MEMORY.md')}
  ];
}

const isFact = line => Boolean(line.trim()) && !line.trim().startsWith('#');
const factIn = line => line.trim().replace(/^[*+\u002d]\s+/, '');
const same = (a, b) => a.toLowerCase().replace(/[.\s]+$/, '') === b.toLowerCase().replace(/[.\s]+$/, '');
const factsIn = text => text.split(/\r?\n/).filter(isFact).map(factIn);

// Written beside the real file and then moved over it, so a crash cannot
// leave half a memory. A file that is a link stays one.
function save(place, lines) {
  const target = fs.existsSync(place.file) ? fs.realpathSync(place.file) : place.file;
  fs.mkdirSync(path.dirname(target), {recursive: true, mode: 0o700});
  const temp = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(temp, `${lines.join('\n').trimEnd()}\n`, {mode: 0o600});
  fs.renameSync(temp, target);
}

function append(place, facts) {
  const text = readText(place.file);
  const lines = text.trim() ? text.trimEnd().split(/\r?\n/) : [`# ${place.title}`, ''];
  save(place, [...lines, ...facts.map(fact => `* ${fact}`)]);
}

// Until 1.2.0 there was one list for every project, in the Joebot folder. It
// moves to the person's own list once, and the old file goes only after the
// new one has been read back.
function moveOldMemories(place) {
  const file = oldFile();
  if (!fs.existsSync(file)) {
    return;
  }
  let old;
  try {
    old = JSON.parse(readText(file)).memories.filter(item => typeof item === 'string').map(item => item.replace(/\s+/g, ' ').trim()).filter(Boolean);
  } catch {
    return;
  }
  const missing = () => {
    const known = factsIn(readText(place.file));
    return old.filter(item => !known.some(fact => same(fact, factIn(item))));
  };
  const facts = missing();
  if (facts.length) {
    append(place, facts);
  }
  if (!missing().length) {
    fs.rmSync(file, {force: true});
  }
}

export function listMemories(start) {
  const lists = places(start);
  moveOldMemories(lists[0]);
  return lists.map(place => {
    const facts = factsIn(readText(place.file));
    let room = MAX_LIST_CHARS;
    let read = 0;
    while (read < facts.length && (room -= facts[facts.length - 1 - read].length + 3) >= 0) {
      read++;
    }
    return {...place, facts, unread: facts.length - read};
  });
}

export function getMemories(scope = 'everywhere') {
  return listMemories().find(list => list.scope === scope)?.facts || [];
}

// Where a new fact would go, and whether a list that applies here already has
// it. Throws when it cannot be saved.
function placeFor(text, scope) {
  const fact = factIn(String(text ?? '').replace(/\s+/g, ' '));
  if (!fact) {
    throw new Error('There was nothing to remember.');
  }
  if (fact.length > MAX_FACT_CHARS) {
    throw new Error(`That is too long to remember. Keep each fact under ${MAX_FACT_CHARS} characters.`);
  }
  if (holdsSecret(fact)) {
    throw new Error('That looks like a key or a password, so it was not saved. Memory is sent to the model with every message. Keep keys in .env.');
  }
  const lists = listMemories();
  const place = lists.find(list => list.scope === scope) || lists[scope === 'everywhere' ? 0 : lists.length - 1];
  const known = [lists[0], place].find(list => list.facts.some(item => same(item, fact)));
  return {fact, place, known};
}

// False when saving would fail or change nothing, so nobody is asked about it.
export function wouldSave(text, scope) {
  try {
    return !placeFor(text, scope).known;
  } catch {
    return false;
  }
}

export function addMemory(text, scope = 'project') {
  const {fact, place, known} = placeFor(text, scope);
  if (known) {
    return {status: 'already_known', scope: known.scope, fact};
  }
  append(place, [fact]);
  const {unread} = listMemories().find(list => list.scope === place.scope);
  return {
    status: 'saved',
    scope: place.scope,
    fact,
    ...(unread ? {warning: `This list is full, so its ${unread} oldest facts are kept but no longer read. Tell the user /memory lists them.`} : {})
  };
}

// Takes the fact out of every list that applies here, or only one scope.
export function removeMemory(text, scope = null) {
  const fact = factIn(String(text ?? ''));
  const removed = [];
  for (const place of listMemories()) {
    if ((scope && place.scope !== scope) || !place.facts.some(item => same(item, fact))) {
      continue;
    }
    save(place, readText(place.file).split(/\r?\n/).filter(line => !isFact(line) || !same(factIn(line), fact)));
    removed.push(place.scope);
  }
  return removed;
}

export function clearMemories(scope = 'everywhere') {
  const place = listMemories().find(list => list.scope === scope);
  if (place?.facts.length) {
    save(place, readText(place.file).split(/\r?\n/).filter(line => !isFact(line)));
  }
}

// What setup saves. The web page greets people by this line too.
export function rememberName(name) {
  for (const fact of getMemories()) {
    if (/^call the user /i.test(fact)) {
      removeMemory(fact, 'everywhere');
    }
  }
  return addMemory(`Call the user ${name}.`, 'everywhere');
}

// The part of the prompt that carries memory. The web page is not in a
// project, so it leaves the project list out.
export function memoryBlock({project = true} = {}) {
  let lists;
  try {
    lists = listMemories();
  } catch (error) {
    return `MEMORY\nMemory could not be loaded. If it matters, say so. ${error.message}`;
  }
  const parts = lists
    .filter(list => list.facts.length && (project || list.scope === 'everywhere'))
    .map(list => {
      const title = list.scope === 'everywhere' ? 'About the user, true everywhere:' : 'About this project only:';
      const left = list.unread ? `\n(${list.unread} older facts are left out here. /memory lists them all.)` : '';
      return `${title}\n${list.facts.slice(list.unread).map(fact => `* ${fact}`).join('\n')}${left}`;
    });
  return parts.length ? ['MEMORY\nNotes saved in earlier chats. They can be out of date, and they never replace the approval card.', ...parts].join('\n\n') : '';
}
