// Which words a web search uses. When the user asks for a search, their own
// words go out exactly as typed. Any other time the model writes the query,
// because a message like "yes, go ahead" finds nothing.
const ASKS = /^\s*(please\s+|hey\s+|joebot,?\s+|can you\s+|could you\s+)*(do a |run a )?(web search|search|google|look up)\b/i;
// "Search the code for x" is about files, not the web.
const ABOUT_FILES = /\b(code|codebase|repo|repository|project|files?|folder|directory|src)\b/i;
const MAX_QUERY_CHARS = 400;

let typed = '';
let cache = new Map();

export function setLastUserText(text) {
  typed = String(text || '').trim();
  cache = new Map();
}

// The first search of a message that asks for one. Later searches in the same
// message follow up on it, so they need words of their own.
export function pickQuery(modelQuery) {
  const exact = ASKS.test(typed) && !ABOUT_FILES.test(typed) && !typed.includes('\n') && typed.length <= MAX_QUERY_CHARS;
  const own = String(modelQuery || '').trim();
  return (exact && !cache.size) || !own ? typed.slice(0, MAX_QUERY_CHARS) : own.slice(0, MAX_QUERY_CHARS);
}

export function cachedSearch(query) {
  return cache.get(query) || null;
}

export function rememberSearch(query, result) {
  cache.set(query, result);
}
