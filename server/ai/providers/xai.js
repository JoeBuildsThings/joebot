import {readChatStream} from './openaiStream.js';

// xAI Grok through its OpenAI compatible chat completions endpoint.
// The default model is grok-build-0.1, xAI's agentic coding model; set
// XAI_MODEL to use another Grok model.
const URL = 'https://api.x.ai/v1/chat/completions';

export async function generate({messages, model, maxTokens, tools, toolChoice, onText, signal}) {
  const apiKey = process.env.XAI_API_KEY;

  if (!apiKey) {
    throw new Error('xAI API key is missing');
  }

  const useStream = typeof onText === 'function';

  const body = {
    model,
    messages,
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
    const text = await response.text().catch(() => '');
    let detail = '';
    try {
      const data = JSON.parse(text);
      const reason = data?.error?.message ?? data?.error ?? '';
      detail = typeof reason === 'string' ? reason : JSON.stringify(reason);
    } catch {
      detail = text.replace(/\s+/g, ' ').slice(0, 200);
    }
    const error = new Error(`xAI request failed with status ${response.status}${detail ? `: ${detail}` : ''}`);
    error.status = response.status;
    throw error;
  }

  if (!useStream) {
    const data = await response.json();
    const choice = data?.choices?.[0];

    if (!choice) {
      throw new Error('xAI returned an invalid response');
    }

    return {
      reply: choice.message?.content || '',
      toolCalls: choice.message?.tool_calls || [],
      raw: data
    };
  }

  const {reply, toolCalls} = await readChatStream(response.body, onText, 'xai');

  return {reply, toolCalls, raw: null};
}
