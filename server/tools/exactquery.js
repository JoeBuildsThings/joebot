// web_search sends the user's exact typed message, not the model's rewrite.
let lastUserText = '';
let cached = null;

export function setLastUserText(text) {
  lastUserText = String(text || '');
  cached = null;
}

export function pickQuery(modelQuery) {
  const raw = lastUserText.trim();
  return raw || modelQuery;
}

// One search per typed message: a repeat call in the same turn would send
// the same words again, so it reuses the first result.
export function cachedSearch(query) {
  return cached && cached.query === query ? cached.result : null;
}

export function rememberSearch(query, result) {
  cached = {query, result};
}
