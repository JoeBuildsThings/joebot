export async function generate({messages, model, tools, toolChoice, signal}) {
  const apiKey = process.env.OPENROUTER_API_KEY;

  if (!apiKey) {
    const error = new Error('OpenRouter API key is missing');
    error.status = 503;
    throw error;
  }

  // Free tiers only: a model id without :free is billed per token.
  if (!String(model).endsWith(':free')) {
    throw new Error(`OpenRouter model ${model} is not a free model. Set OPENROUTER_MODEL to a model id ending in :free.`);
  }

  const body = {
    model,
    messages,
    ...(tools && tools.length ? {tools} : {}),
    ...(tools && tools.length && toolChoice ? {tool_choice: toolChoice} : {})
  };

  const response = await fetch(
    'https://openrouter.ai/api/v1/chat/completions',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        'HTTP-Referer': 'http://127.0.0.1:8765',
        'X-Title': 'JOEBOT'
      },
      body: JSON.stringify(body),
      signal
    }
  );

  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {}

  if (!response.ok || !data) {
    const detail = data?.error?.message || text.replace(/\s+/g, ' ').slice(0, 200);
    const error = new Error(`OpenRouter request failed with status ${response.status}: ${detail}`);
    error.status = response.status;
    throw error;
  }

  const choice = data?.choices?.[0];

  return {
    reply: choice?.message?.content || '',
    toolCalls: choice?.message?.tool_calls || [],
    raw: data
  };
}
