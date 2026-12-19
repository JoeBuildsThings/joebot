// OpenRouter is the only model provider. Every model here must be a free
// variant (id ending in :free) so JOEBOT never spends credit.
//
// The list is sent as OpenRouter's models array: OpenRouter tries each model
// in order on its side when one is down or rate limited, in a single request.
// Keep it to three entries; longer fallback lists are rejected.
//
// OPENROUTER_MODEL replaces the first entry. OPENROUTER_FALLBACKS, a comma
// separated list, replaces the rest (set it empty for no fallbacks).

const DEFAULT_MODEL = 'nvidia/nemotron-3-ultra-550b-a55b:free';
const DEFAULT_FALLBACKS = ['z-ai/glm-5.3:free', 'google/gemma-4-31b-it:free'];
const MAX_MODELS = 3;

// inputTokens is the most prompt tokens JOEBOT sends in one request, system
// prompt and tool schemas included. Free models accept far more, but a
// smaller prompt is faster on a phone connection and keeps replies focused.
const INPUT_TOKENS = Number(process.env.JOEBOT_INPUT_TOKENS) || 60000;

function parseList(value) {
  return String(value)
    .split(',')
    .map(item => item.trim())
    .filter(Boolean);
}

export function buildModelList(env = process.env) {
  const primary = (env.OPENROUTER_MODEL || '').trim() || DEFAULT_MODEL;
  const fallbacks = env.OPENROUTER_FALLBACKS === undefined ? DEFAULT_FALLBACKS : parseList(env.OPENROUTER_FALLBACKS);
  const unique = [...new Set([primary, ...fallbacks])].slice(0, MAX_MODELS);
  return unique.map(model => ({provider: 'openrouter', model, inputTokens: INPUT_TOKENS}));
}

export default {
  all: buildModelList()
};
