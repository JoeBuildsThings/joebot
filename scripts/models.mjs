// npm run models: asks each configured model for one word, one at a time with
// no fallback, and prints which ones answer. Models are retired often, free
// ones most of all; this shows when one has gone. Each check is one request.
import '../server/env.js';

const {generate, listModels} = await import('../server/ai/router.js');
const {default: endpoint} = await import('../server/config/endpoint.js');
const messages = [{role: 'user', content: 'Reply with the single word ready.'}];

if (endpoint.problem) {
  console.error(endpoint.problem);
  process.exit(1);
}

console.log(`Models on ${endpoint.name}`);
for (const item of listModels()) {
  try {
    const result = await generate({messages, prefer: item, exact: true});
    console.log(`OK    ${item.model}: ${result.reply.trim().slice(0, 60)}`);
  } catch (error) {
    console.log(`FAIL  ${item.model}: ${error.message.slice(0, 200)}`);
  }
}
