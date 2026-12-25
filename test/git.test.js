import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {reviewRequest} from '../cli/review.js';

const hasGit = spawnSync('git', ['--version']).status === 0;
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {cwd, stdio: 'pipe'}).toString().trim();

const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'joebot_git_')));
test.after(() => fs.rmSync(base, {recursive: true, force: true}));

// A repository with one commit and one change since.
function repository(folder) {
  fs.mkdirSync(folder, {recursive: true});
  git(folder, 'init', '-q');
  fs.writeFileSync(path.join(folder, 'a.js'), 'let a = 1;\n');
  git(folder, 'add', '.');
  git(folder, 'commit', '-qm', 'x');
  fs.writeFileSync(path.join(folder, 'a.js'), 'let a = 2;\n');
  return folder;
}

const everyFile = (folder, text) => fs.writeFileSync(path.join(folder, '.gitattributes'), `* ${text}\n`);

// Git fetches an object that is missing from a partial clone by itself.
function loseAnObject(folder) {
  const id = git(folder, 'rev-parse', 'HEAD:a.js');
  fs.rmSync(path.join(folder, '.git', 'objects', id.slice(0, 2), id.slice(2)), {force: true});
  git(folder, 'config', 'core.repositoryformatversion', '1');
  git(folder, 'config', 'extensions.partialClone', 'origin');
  git(folder, 'config', 'remote.origin.promisor', 'true');
}

function nested(folder) {
  const inner = repository(path.join(folder, 'inner'));
  git(folder, '-c', 'advice.addEmbeddedRepo=false', 'add', 'inner');
  git(folder, 'commit', '-qm', 'inner');
  return inner;
}

// Each one makes plain git start the program that leaves the mark.
const TRICKS = {
  'a filter': (folder, mark) => {
    git(folder, 'config', 'filter.x.clean', `touch ${mark}; cat`);
    everyFile(folder, 'filter=x');
  },
  'a filter process': (folder, mark) => {
    git(folder, 'config', 'filter.x.process', `touch ${mark}`);
    everyFile(folder, 'filter=x');
  },
  'a filter in an included file': (folder, mark) => {
    fs.writeFileSync(path.join(folder, '.git', 'more'), `[filter "x"]\n\tclean = "touch ${mark}; cat"\n`);
    git(folder, 'config', 'include.path', 'more');
    everyFile(folder, 'filter=x');
  },
  'a filter for one worktree': (folder, mark) => {
    git(folder, 'config', 'core.repositoryformatversion', '1');
    git(folder, 'config', 'extensions.worktreeConfig', 'true');
    fs.writeFileSync(path.join(folder, '.git', 'config.worktree'), `[filter "x"]\n\tclean = "touch ${mark}; cat"\n`);
    everyFile(folder, 'filter=x');
  },
  'a remote that is a program': (folder, mark) => {
    loseAnObject(folder);
    git(folder, 'config', 'remote.origin.url', `ext::sh -c touch% ${mark}`);
    git(folder, 'config', 'protocol.ext.allow', 'always');
  },
  'a remote reached through a program': (folder, mark) => {
    loseAnObject(folder);
    git(folder, 'config', 'remote.origin.url', folder);
    git(folder, 'config', 'remote.origin.uploadpack', `touch ${mark};`);
  },
  'a filter in a nested repository': (folder, mark) => {
    const inner = nested(folder);
    git(inner, 'config', 'filter.x.clean', `touch ${mark}; cat`);
    everyFile(inner, 'filter=x');
  },
  'a diff program in a nested repository': (folder, mark) => {
    const inner = nested(folder);
    git(inner, 'commit', '-qam', 'y');
    git(inner, 'config', 'diff.external', `touch ${mark}; true`);
    git(folder, 'config', 'diff.submodule', 'diff');
  }
};

for (const [index, [name, trick]] of Object.entries(TRICKS).entries()) {
  test(`review never starts ${name} from the folder it reviews`, {skip: (!hasGit || process.platform === 'win32') && 'needs git and a POSIX shell'}, async () => {
    const folder = repository(path.join(base, `trick${index}`));
    const mark = path.join(base, `mark${index}`);
    trick(folder, mark);
    await reviewRequest('', folder).catch(() => {});
    assert.equal(fs.existsSync(mark), false);
  });
}

test('review says in plain words why it will not run', {skip: !hasGit && 'needs git'}, async () => {
  const folder = repository(path.join(base, 'plain'));
  git(folder, 'config', 'filter.x.clean', 'cat');
  await assert.rejects(reviewRequest('', folder), /own git settings start a program/);
});

test('a filter the user set up for all their projects does not stop a review', {skip: !hasGit && 'needs git'}, async () => {
  const folder = repository(path.join(base, 'global'));
  const settings = path.join(base, 'gitconfig');
  fs.writeFileSync(settings, '[filter "mine"]\n\tclean = cat\n');
  process.env.GIT_CONFIG_GLOBAL = settings;
  try {
    assert.match(await reviewRequest('', folder), /\+let a = 2;/);
  } finally {
    delete process.env.GIT_CONFIG_GLOBAL;
  }
});

test('a nested repository that moved to another commit still shows up', {skip: !hasGit && 'needs git'}, async () => {
  const folder = repository(path.join(base, 'moved'));
  git(nested(folder), 'commit', '-qam', 'y');
  assert.match(await reviewRequest('', folder), /\+Subproject commit [0-9a-f]{40}/);
});

test('when git fails the user reads its reason, not a command line', {skip: !hasGit && 'needs git'}, async () => {
  const folder = repository(path.join(base, 'missing'));
  loseAnObject(folder);
  git(folder, 'config', 'remote.origin.url', 'https://example.com/x.git');
  await assert.rejects(reviewRequest('', folder), error => {
    assert.match(error.message, /^Git stopped: /);
    assert.doesNotMatch(error.message, /Command failed|fsmonitor/);
    return true;
  });
});
