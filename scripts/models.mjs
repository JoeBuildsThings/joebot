// npm run models: asks each model in server/config/models.js for one word,
// one model at a time with no fallback, and prints which ones answer. Free
// models are retired often on OpenRouter; this shows when one has gone.
// Each check uses one free request.
import path from 'path';
import fs from 'fs';
import {fileURLToPath} from 'url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(root, '.env');
if (fs.existsSync(envFile)) {
  process.loadEnvFile(envFile);
}

const {generate, listModels} = await import('../server/ai/router.js');
const messages = [{role: 'user', content: 'Reply with the single word ready.'}];

for (const item of listModels()) {
  try {
    const result = await generate({messages, prefer: item, exact: true});
    console.log(`OK    ${item.model}: ${result.reply.trim().slice(0, 60)}`);
  } catch (error) {
    console.log(`FAIL  ${item.model}: ${error.message.slice(0, 200)}`);
  }
}
