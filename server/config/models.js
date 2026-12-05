// inputTokens is the most prompt tokens JOEBOT sends to that model in one
// request, system prompt and tool schemas included. Groq free tier counts
// input tokens against an 8000 tokens per minute limit, so it gets headroom.
//
// xAI Grok goes first when XAI_API_KEY is set; the router skips any
// provider with no key. The second Grok entry reaches the same
// model through Puter, so Grok stays available without an xAI key.
const all = [
  {provider: 'xai', model: process.env.XAI_MODEL || 'grok-build-0.1', inputTokens: 60000},
  {provider: 'groq', model: 'openai/gpt-oss-120b', inputTokens: 6000},
  {
    provider: 'openrouter',
    model: process.env.OPENROUTER_MODEL || 'nvidia/nemotron-3-ultra-550b-a55b:free',
    inputTokens: 60000
  },
  {provider: 'gemini', model: 'gemini-3.6-flash', inputTokens: 60000},
  {provider: 'puter', model: 'x-ai/grok-build-0.1', inputTokens: 30000},
  {provider: 'puter', model: 'default', inputTokens: 30000}
];

export default {all};

const keys = {
  xai: 'XAI_API_KEY',
  groq: 'GROQ_API_KEY',
  openrouter: 'OPENROUTER_API_KEY',
  gemini: 'GEMINI_API_KEY',
  puter: 'PUTER_AUTH_TOKEN'
};

export function isConfigured(item) {
  return Boolean(process.env[keys[item.provider]]);
}

// The first model whose provider has a key, for display. Read at call time
// because .env can load after this module.
export function firstConfigured(list = all) {
  return list.find(isConfigured) || list[0];
}
