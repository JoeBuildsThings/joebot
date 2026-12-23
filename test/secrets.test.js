import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {mayHoldSecrets} from '../server/tools/secrets.js';
import {listFiles, readFile} from '../server/tools/filesystem.js';
import {runCommand} from '../server/tools/shell.js';

const dir = 'test/tmp_secrets';
test.beforeEach(() => {
  fs.rmSync(dir, {recursive: true, force: true});
  fs.mkdirSync(dir, {recursive: true});
});
test.after(() => fs.rmSync(dir, {recursive: true, force: true}));

test('files that hold keys are recognised, and ordinary ones are not', () => {
  for (const name of [
    '.env', '.ENV.local', 'app/prod.env', '.npmrc', '.netrc', '.pypirc', 'id_rsa', 'keys/id_ed25519', 'server.pem', 'tls.KEY', 'release.keystore',
    'serviceAccount.json', 'service-account-prod.json', 'my_service_account.json', 'credentials.json', 'aws-credentials.json', 'client_secret_123.json',
    'secrets.yml', '.aws/config', '.git/config', 'win\\.ssh\\config', 'terraform.tfstate'
  ]) {
    assert.equal(mayHoldSecrets(name), true, name);
  }
  for (const name of [
    '.env.example', '.env.sample', '.env.template', 'src/env.js', 'id_rsa.pub', 'server/tools/secrets.js', 'keys.js', 'monkey.json', 'credentials.md',
    'src/environment.ts', '.gitignore', '.github/workflows/ci.yml', 'service.json', 'notes.env.md'
  ]) {
    assert.equal(mayHoldSecrets(name), false, name);
  }
});

test('a private key under another name is not read, but code about keys is', async () => {
  const mark = '\u002d'.repeat(5);
  fs.writeFileSync(path.join(dir, 'notes.txt'), `${mark}BEGIN OPENSSH PRIVATE KEY${mark}\nabc\n`);
  await assert.rejects(readFile(`${dir}/notes.txt`), /private key/);
  fs.writeFileSync(path.join(dir, 'code.js'), `const start = '${mark}BEGIN PRIVATE KEY${mark}';\n`);
  assert.match((await readFile(`${dir}/code.js`)).content, /const start/);
});

test('sample settings can be read, and hidden files are listed', async () => {
  fs.writeFileSync(path.join(dir, '.env.example'), 'PORT=1\n');
  fs.mkdirSync(path.join(dir, '.github'));
  assert.match((await readFile(`${dir}/.env.example`)).content, /PORT=1/);
  assert.deepEqual((await listFiles(dir)).map(entry => entry.name).sort(), ['.env.example', '.github']);
});

test('a pipe is refused instead of waited on', {skip: process.platform === 'win32' && 'needs mkfifo'}, async () => {
  spawnSync('mkfifo', [path.join(dir, 'pipe')]);
  await assert.rejects(readFile(`${dir}/pipe`), /not a regular file/);
});

test('commands about process.env and sample files run, and dotenv files stay blocked', async () => {
  for (const command of ['node -e "console.log(process.env.HOME ? 1 : 1)"', 'node -p "typeof process.env"', 'echo .env.example']) {
    assert.equal((await runCommand(command)).success, true, command);
  }
  for (const command of ['cat .env', 'cat ./config/.env.local', 'cat .env*', 'cat prod.env', 'cp .env x', 'cat ".env"', 'cat .env.example .env', 'cat .env;ls']) {
    await assert.rejects(runCommand(command), /blocked/, command);
  }
});
