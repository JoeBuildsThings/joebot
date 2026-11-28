import {pickQuery, cachedSearch, rememberSearch} from './exactquery.js';
const MAX_RESULTS = 5;

export async function searchWeb(modelQuery) {
  const query = pickQuery(modelQuery);
  const apiKey = process.env.TAVILY_API_KEY;

  if (!apiKey) {
    throw new Error('Tavily API key is missing');
  }

  if (typeof query !== 'string' || !query.trim()) {
    throw new Error('A search query is required');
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
    throw new Error(data?.error || `Tavily request failed with status ${response.status}`);
  }

  const results = (data.results || []).map(item => ({
    title: item.title,
    url: item.url,
    snippet: item.content
  }));

  const result = {
    query,
    answer: data.answer || null,
    results
  };
  rememberSearch(query, result);
  return result;
}
