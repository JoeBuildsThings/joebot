// npm run setup: choose a model service, paste a key, pick a model. Writes
// .env, then sends one short message to prove it works. Same steps on
// Windows, macOS, Linux and Android.
import '../server/nodecheck.js';
import {ensureInstalled, npm, root} from './install.mjs';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {readEndpoint} from '../server/config/endpoint.js';
import {available, generate} from '../server/ai/providers/chat.js';
import {rememberName} from '../server/ai/memory.js';
import {mergeEnv, unsafeValue} from './envfile.mjs';

const ENV_FILE = process.env.JOEBOT_ENV_FILE || path.join(root, '.env');

const SERVICES = [
  ['OpenRouter (free models)', '', 'https://openrouter.ai/keys'],
  ['OpenAI', 'https://api.openai.com/v1', 'https://platform.openai.com/api-keys'],
  ['Google Gemini', 'https://generativelanguage.googleapis.com/v1beta/openai', 'https://aistudio.google.com/apikey'],
  ['Groq', 'https://api.groq.com/openai/v1', 'https://console.groq.com/keys'],
  ['Anthropic', 'https://api.anthropic.com/v1', 'https://console.anthropic.com/settings/keys'],
  ['Ollama on this computer', 'http://localhost:11434/v1', null],
  ['Another service (paste its address)', null, null]
];

// The joebot command, when some folder on PATH already has it.
function commandTarget() {
  const names = process.platform === 'win32' ? ['joebot.cmd'] : ['joebot'];
  for (const folder of (process.env.PATH || '').split(path.delimiter).filter(Boolean)) {
    for (const name of names) {
      try {
        return fs.realpathSync(path.join(folder, name));
      } catch {}
    }
  }
  return null;
}

// Makes typing joebot work in any folder. Returns what to type.
function addCommand() {
  const direct = `node "${path.join(root, 'bin', 'joebot.js')}"`;
  if (commandTarget() === fs.realpathSync(path.join(root, 'bin', 'joebot.js'))) {
    return 'joebot';
  }
  const result = npm(['link', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error'], {stdio: 'ignore'});
  if (result.status === 0 && commandTarget()) {
    return 'joebot';
  }
  console.log('\nCould not add the joebot command, which usually means npm may not write to its global folder.');
  return direct;
}

ensureInstalled();

const rl = readline.createInterface({input: process.stdin, output: process.stdout});
const lines = rl[Symbol.asyncIterator]();
let hidden = false;
const write = rl._writeToOutput?.bind(rl);
if (write) {
  // Keep a pasted key off the screen and out of the scrollback.
  rl._writeToOutput = text => {
    if (!hidden) {
      write(text);
    }
  };
}

async function ask(question, {secret = false} = {}) {
  process.stdout.write(question);
  hidden = secret;
  const {value, done} = await lines.next();
  hidden = false;
  if (secret) {
    process.stdout.write('\n');
  }
  if (done) {
    throw new Error('Setup was closed before it finished. Nothing was saved.');
  }
  return value.trim();
}

async function askValue(question, options = {}) {
  for (;;) {
    const value = await ask(question, options);
    if (!value && options.optional) {
      return '';
    }
    if (value && !unsafeValue(value)) {
      return value;
    }
    console.log(value ? 'That has a space, quote or # in it. Paste just the value.' : 'This one is needed.');
  }
}

async function pickService() {
  console.log('Which service should JOEBOT use?\n');
  SERVICES.forEach(([label], index) => console.log(`  ${index + 1}. ${label}`));
  for (;;) {
    const choice = SERVICES[Number(await ask('\nNumber: ')) - 1];
    if (!choice) {
      console.log(`Type a number from 1 to ${SERVICES.length}.`);
      continue;
    }
    if (choice[1] !== null) {
      return {base: choice[1], keys: choice[2]};
    }
    const base = await askValue('Base address, such as https://example.com/v1: ');
    const {base: ok, problem} = readEndpoint({JOEBOT_BASE_URL: base, JOEBOT_API_KEY: 'x', JOEBOT_MODEL: 'x'});
    if (ok) {
      return {base, keys: null};
    }
    console.log(problem);
  }
}

async function pickModel(endpoint) {
  let ids = [];
  try {
    ids = await available({endpoint, signal: AbortSignal.timeout(20000)});
  } catch (error) {
    console.log(`\nCould not list the models: ${error.message}\nYou can still type a model id.`);
  }
  if (endpoint.openrouter) {
    ids = ids.filter(id => id.endsWith(':free'));
  }
  ids.sort();
  const shown = ids.slice(0, 40);
  if (shown.length) {
    console.log(`\nModels on ${endpoint.name}:\n`);
    shown.forEach((id, index) => console.log(`  ${String(index + 1).padStart(2)}. ${id}`));
    if (ids.length > shown.length) {
      console.log(`  and ${ids.length - shown.length} more. You can type any model id.`);
    }
  }
  const optional = endpoint.openrouter;
  const hint = optional ? ', or Enter for the free defaults' : '';
  const answer = await askValue(`\nModel number or id${hint}: `, {optional});
  return shown[/^\d+$/.test(answer) ? Number(answer) - 1 : -1] || answer;
}

async function main() {
  const service = await pickService();
  const local = service.base && readEndpoint({JOEBOT_BASE_URL: service.base}).local;
  if (service.keys) {
    console.log(`\nCreate a key at ${service.keys}`);
  }
  const key = await askValue(`API key${local ? ' (Enter if it needs none)' : ''}, hidden as you paste: `, {secret: true, optional: local});

  const settings = {
    JOEBOT_BASE_URL: service.base || null,
    JOEBOT_API_KEY: key || null,
    JOEBOT_MODEL: null,
    JOEBOT_FALLBACKS: null
  };
  const asEnv = () => Object.fromEntries(Object.entries(settings).filter(([, value]) => value));
  settings.JOEBOT_MODEL = (await pickModel(readEndpoint(asEnv()))) || null;
  // Another service's model names would never work here, and one model the
  // user chose on purpose should not be swapped for a different one.
  if (settings.JOEBOT_MODEL) {
    settings.JOEBOT_FALLBACKS = '';
  }

  const name = (await ask('\nWhat should JOEBOT call you? Enter to skip: ')).replace(/\s+/g, ' ').replace(/[.\s]+$/, '').slice(0, 40);

  const old = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, 'utf8') : '';
  fs.writeFileSync(ENV_FILE, mergeEnv(old, settings), {mode: 0o600});
  if (process.platform !== 'win32') {
    fs.chmodSync(ENV_FILE, 0o600);
  }
  console.log(`\nSaved to ${ENV_FILE}`);
  if (name) {
    try {
      rememberName(name);
    } catch (error) {
      console.log(`Your name was not saved: ${error.message}`);
    }
  }

  const endpoint = readEndpoint({...asEnv(), JOEBOT_ALLOW_PAID: process.env.JOEBOT_ALLOW_PAID});
  const {buildModelList} = await import('../server/config/models.js');
  const models = buildModelList(asEnv()).map(item => item.model);
  const command = addCommand();
  console.log(`Testing ${models[0]} on ${endpoint.name}...`);
  try {
    const result = await generate({
      endpoint,
      models,
      messages: [{role: 'user', content: 'Reply with the single word ready.'}],
      signal: AbortSignal.timeout(60000)
    });
    console.log(result.reply.trim() ? `It answered. JOEBOT is ready: go to a project folder and type ${command}` : 'It connected but sent an empty reply. Try another model.');
  } catch (error) {
    console.log(`The settings are saved, but the test failed: ${error.message}`);
    process.exitCode = 1;
  }
}

try {
  await main();
} catch (error) {
  console.error(`\n${error.message}`);
  process.exitCode = 1;
} finally {
  rl.close();
}
