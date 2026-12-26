import {pickQuery, cachedSearch, rememberSearch} from './exactquery.js';
import {holdsSecret} from './shell.js';
import {noteAddresses} from './webpage.js';

const MAX_RESULTS = 5;

export async function searchWeb(modelQuery) {
  const query = pickQuery(modelQuery);
  const apiKey = process.env.TAVILY_API_KEY;

  if (!apiKey) {
    throw new Error('TAVILY_API_KEY is not set, so web search is off. Get a free key at tavily.com and add it to .env.');
  }

  if (typeof query !== 'string' || !query.trim()) {
    throw new Error('No search query was given.');
  }

  if (holdsSecret(query)) {
    throw new Error('That query holds something like a key or password, so it was not sent.');
  }

  const reused = cachedSearch(query);
  if (reused) {
    return {...reused, note: 'Same search as earlier in this turn, result reused.'};
  }

  const response = await fetch('https://api.tavily.com/search', {
    method: 'POST',
    headers: {'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}`},
    signal: AbortSignal.timeout(20000),
    body: JSON.stringify({
      query,
      max_results: MAX_RESULTS,
      include_answer: true
    })
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(`Web search failed (Tavily status ${response.status})${data?.error ? `: ${data.error}` : '.'}`);
  }

  const results = (data.results || []).map(item => ({
    title: item.title,
    url: item.url,
    snippet: item.content
  }));

  // The model may open what a search returned without asking again.
  noteAddresses(results.map(item => item.url).join(' '));

  const result = {
    query,
    answer: data.answer || null,
    results
  };
  rememberSearch(query, result);
  return result;
}
