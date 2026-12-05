// Reads an OpenAI style chat completions stream (server sent events) and
// returns the full reply and any tool calls. Groq and xAI both use it.
export async function readChatStream(body, onText, idPrefix) {
  const decoder = new TextDecoder();
  const calls = [];
  let reply = '';
  let pending = '';

  for await (const chunk of body) {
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
    .map((call, index) => (call.id ? call : {...call, id: `${idPrefix}_call_${index}_${Date.now()}`}));

  return {reply, toolCalls};
}
