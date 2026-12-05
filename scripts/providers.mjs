// npm run providers: sends one short prompt to every model in
// server/config/models.js and prints which ones answer. Goes through the
// router, so it tests exactly what joebot itself uses.
import path from 'path';
import fs from 'fs';
import {fileURLToPath} from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(root, '.env');
if (fs.existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

const {default: models, isConfigured} = await import('../server/config/models.js');
const {generate} = await import('../server/ai/router.js');

const messages = [{role: 'user', content: 'Reply with the single word ready.'}];

for (const item of models.all) {
  const name = `${item.provider} ${item.model}`;
  if (!isConfigured(item)) {
    console.log(`SKIP  ${name}: no key set`);
    continue;
  }
  try {
    const result = await generate({messages, prefer: item});
    if (result.provider === item.provider && result.model === item.model) {
      console.log(`OK    ${name}: ${result.reply.trim().slice(0, 60)}`);
    } else {
      console.log(`FAIL  ${name}: ${result.failures[0] || 'skipped'}`);
    }
  } catch (error) {
    console.log(`FAIL  ${name}: ${error.message.slice(0, 200)}`);
  }
}
process.exit(0);
