// The models JOEBOT tries, first to last.
//
// JOEBOT_MODEL is the first model and JOEBOT_FALLBACKS, a comma separated
// list, is what to try when it is busy or down. On OpenRouter both have free
// defaults, and the older OPENROUTER_MODEL and OPENROUTER_FALLBACKS still work.
import endpoint, {readEndpoint} from './endpoint.js';

const DEFAULT_MODEL = 'nvidia/nemotron-3-ultra-550b-a55b:free';
const DEFAULT_FALLBACKS = ['z-ai/glm-5.3:free', 'google/gemma-4-31b-it:free'];
// OpenRouter rejects longer fallback lists.
const MAX_MODELS = 3;

// inputTokens is the most prompt tokens JOEBOT sends in one request, system
// prompt and tool schemas included. Many models accept far more, but a
// smaller prompt is faster on a slow connection and keeps replies focused.
const DEFAULT_INPUT_TOKENS = 60000;

function parseList(value) {
  return String(value)
    .split(',')
    .map(item => item.trim())
    .filter(Boolean);
}

export function buildModelList(env = process.env) {
  const {name, openrouter} = readEndpoint(env);
  const inputTokens = Number(env.JOEBOT_INPUT_TOKENS) || DEFAULT_INPUT_TOKENS;
  const own = (env.JOEBOT_MODEL || '').trim();
  let primary = own;
  let fallbacks = env.JOEBOT_FALLBACKS;

  if (openrouter) {
    primary = own || (env.OPENROUTER_MODEL || '').trim() || DEFAULT_MODEL;
    fallbacks ??= env.OPENROUTER_FALLBACKS ?? DEFAULT_FALLBACKS.join(',');
  }

  // Never empty, so the interface has something to show; endpoint.problem
  // stops the request before this placeholder could be sent.
  const unique = [...new Set([primary || 'no model set', ...parseList(fallbacks ?? '')])].slice(0, MAX_MODELS);
  return unique.map(model => ({provider: name, model, inputTokens}));
}

export default {
  name: endpoint.name,
  all: buildModelList()
};
