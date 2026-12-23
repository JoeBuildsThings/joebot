// Reads the files and tests every line, off the main thread, so a slow
// pattern cannot freeze the terminal: search.js ends this worker instead.
import fs from 'fs';
import path from 'path';
import {parentPort, workerData} from 'worker_threads';

const {directory, names, source, flags, perFile, maxBytes, maxLine} = workerData;
const pattern = new RegExp(source, flags);
const found = [];
let total = 0;

for (const name of names) {
  let text;
  try {
    const file = path.join(directory, name);
    // lstat, so links are skipped, and pipes and devices too.
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > maxBytes) {
      continue;
    }
    const buffer = fs.readFileSync(file);
    if (buffer.subarray(0, 8192).includes(0)) {
      continue;
    }
    text = buffer.toString('utf8');
  } catch {
    continue;
  }
  const lines = [];
  let count = 0;
  text.split(/\r?\n/).forEach((line, index) => {
    const at = line.slice(0, maxLine).search(pattern);
    if (at < 0) {
      return;
    }
    count++;
    if (lines.length < perFile) {
      // Start near the match, or a long line would not show it.
      const from = at > 120 ? at - 60 : 0;
      lines.push({line: index + 1, text: `${from ? '...' : ''}${line.slice(from, from + 200).trim()}`});
    }
  });
  if (count) {
    total += count;
    found.push({file: name, count, lines});
  }
}

parentPort.postMessage({found, total});
