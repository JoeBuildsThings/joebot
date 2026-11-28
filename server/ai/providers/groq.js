const URL = 'https://api.groq.com/openai/v1/chat/completions';

export async function generate({
  messages,
  model,
  temperature = 0.7,
  maxTokens,
  tools,
  toolChoice,
  onText,
  signal
}) {
  const apiKey = process.env.GROQ_API_KEY;

  if (!apiKey) {
    throw new Error('Groq API key is missing');
  }

  const useStream = typeof onText === 'function';

  const body = {
    model,
    messages,
    temperature,
    ...(useStream ? {stream: true} : {}),
    ...(maxTokens ? {max_tokens: maxTokens} : {}),
    ...(tools && tools.length ? {tools} : {}),
    ...(tools && tools.length && toolChoice ? {tool_choice: toolChoice} : {})
  };

  const response = await fetch(URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`
    },
    body: JSON.stringify(body),
    signal
  });

  if (!response.ok) {
    let message = '';
    try {
      const data = await response.json();
      message = data?.error?.message || '';
    } catch {}
    throw new Error(message || `Groq request failed with status ${response.status}`);
  }

  if (!useStream) {
    const data = await response.json();
    const choice = data?.choices?.[0];

    if (!choice) {
      throw new Error('Groq returned an invalid response');
    }

    return {
      reply: choice.message?.content || '',
      toolCalls: choice.message?.tool_calls || [],
      raw: data
    };
  }

  const decoder = new TextDecoder();
  const calls = [];
  let reply = '';
  let pending = '';

  for await (const chunk of response.body) {
    pending += decoder.decode(chunk, {stream: true});
    const lines = pending.split('\n');
    pending = lines.pop();

    for (const line of lines) {
      const trimmed = line.trim();

      if (!trimmed.startsWith('data:')) {
        continue;
      }

      const payload = trimmed.slice(5).trim();

      if (!payload || payload === '[DONE]') {
        continue;
      }

      let event;

      try {
        event = JSON.parse(payload);
      } catch {
        continue;
      }

      const delta = event?.choices?.[0]?.delta;

      if (!delta) {
        continue;
      }

      if (delta.content) {
        reply += delta.content;
        onText(delta.content);
      }

      for (const piece of delta.tool_calls || []) {
        const index = piece.index ?? 0;
        const slot = calls[index] || {
          id: '',
          type: 'function',
          function: {name: '', arguments: ''}
        };

        if (piece.id) {
          slot.id = piece.id;
        }

        if (piece.function?.name && !slot.function.name) {
          slot.function.name = piece.function.name;
        }

        if (piece.function?.arguments) {
          slot.function.arguments += piece.function.arguments;
        }

        calls[index] = slot;
      }
    }
  }

  // A streamed call can arrive without an id, which breaks the next request
  // that answers it, so give it one.
  const toolCalls = calls
    .filter(call => call && call.function.name)
    .map((call, index) => (call.id ? call : {...call, id: `groq_call_${index}_${Date.now()}`}));

  return {
    reply,
    toolCalls,
    raw: null
  };
}
