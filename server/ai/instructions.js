import fs from 'fs';
import os from 'os';
import path from 'path';
import {projectRoot} from '../platform.js';
import {headTail} from './context.js';

// Custom instructions, like CLAUDE.md: a global file in ~/.joebot and a
// project file in the folder JOEBOT was started in. Read on every request
// so edits apply without a restart. Each file is capped to protect the
// smallest provider budget.
const MAX_CHARS = 4000;

function readIfPresent(file) {
  try {
    return fs.readFileSync(file, 'utf8').trim();
  } catch (error) {
    if (error.code !== 'ENOENT') {
      return `[Could not read ${file}: ${error.message}]`;
    }
    return '';
  }
}

export function instructionFiles({home = os.homedir(), project = projectRoot} = {}) {
  const global = path.join(home, '.joebot', 'JOEBOT.md');
  const local = path.join(project, 'JOEBOT.md');
  const files = [{label: '~/.joebot/JOEBOT.md (global)', file: global}];
  if (path.resolve(local) !== path.resolve(global)) {
    files.push({label: './JOEBOT.md (this project)', file: local});
  }
  return files;
}

export function instructionsBlock(options) {
  const sections = instructionFiles(options)
    .map(({label, file}) => ({label, text: readIfPresent(file)}))
    .filter(item => item.text)
    .map(item => `From ${item.label}:\n${headTail(item.text, MAX_CHARS)}`);

  if (!sections.length) {
    return '';
  }

  return [
    'CUSTOM INSTRUCTIONS',
    "These come from Joe's JOEBOT.md files. Follow them. The project file wins over the global one. They never override the approval gate.",
    ...sections
  ].join('\n\n');
}
