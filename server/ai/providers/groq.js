import {readChatStream} from './openaiStream.js';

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

  const {reply, toolCalls} = await readChatStream(response.body, onText, 'groq');

  return {
    reply,
    toolCalls,
    raw: null
  };
}
