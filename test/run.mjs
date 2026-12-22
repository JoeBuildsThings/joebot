// Lists the test files itself so npm test works the same on Node 20, 22
// and 24 and on Windows, where shells do not expand test/*.test.js.
import {spawnSync} from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import {fileURLToPath} from 'url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const files = fs
  .readdirSync(dir)
  .filter(name => name.endsWith('.test.js'))
  .sort()
  .map(name => path.join(dir, name));

// A scratch data folder, so tests never touch real chats or undo copies.
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'joebot_test_'));
const env = {JOEBOT_DATA_DIR: data, ...process.env};
const result = spawnSync(process.execPath, ['--import', 'tsx', '--test', ...files], {stdio: 'inherit', env});
fs.rmSync(data, {recursive: true, force: true});
process.exit(result.status ?? 1);
