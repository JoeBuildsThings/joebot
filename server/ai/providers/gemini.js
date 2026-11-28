function stripUnsupportedSchemaKeys(node) {
  if (Array.isArray(node)) {
    return node.map(stripUnsupportedSchemaKeys);
  }

  if (node && typeof node === 'object') {
    const cleaned = {};

    for (const [key, value] of Object.entries(node)) {
      if (key === 'additionalProperties' || key === '$schema') {
        continue;
      }

      cleaned[key] = stripUnsupportedSchemaKeys(value);
    }

    return cleaned;
  }

  return node;
}

// Gemini 3 rejects function call history without the thought signature it
// issued. Signatures are kept here by tool call id. Calls made by another
// provider get the placeholder Google documents for foreign calls.
const signatures = new Map();
const FOREIGN_SIGNATURE = 'skip_thought_signature_validator';

function parseJson(text, fallback) {
  try {
    return JSON.parse(text);
  } catch {
    return fallback;
  }
}

function toContents(messages) {
  const contents = [];

  for (const message of messages) {
    if (message.role === 'system') {
      continue;
    }

    if (message.role === 'assistant') {
      const parts = [];

      if (typeof message.content === 'string' && message.content) {
        parts.push({text: message.content});
      }

      (message.tool_calls || []).forEach((call, index) => {
        const part = {
          functionCall: {
            name: call.function?.name,
            args: parseJson(call.function?.arguments || '{}', {})
          }
        };
        const signature = signatures.get(call.id) || (index === 0 && !signatures.has(call.id) ? FOREIGN_SIGNATURE : null);

        if (signature) {
          part.thoughtSignature = signature;
        }

        parts.push(part);
      });

      if (parts.length) {
        contents.push({role: 'model', parts});
      }

      continue;
    }

    if (message.role === 'tool') {
      const part = {
        functionResponse: {
          name: message.name,
          response: {result: parseJson(message.content, message.content)}
        }
      };
      const last = contents[contents.length - 1];

      if (last?.role === 'user' && last.parts.every(item => item.functionResponse)) {
        last.parts.push(part);
      } else {
        contents.push({role: 'user', parts: [part]});
      }

      continue;
    }

    contents.push({role: 'user', parts: [{text: String(message.content ?? '')}]});
  }

  return contents;
}

export async function generate({messages, model, tools, toolChoice, signal}) {
  const apiKey = process.env.GEMINI_API_KEY;

  if (!apiKey) {
    throw new Error('Gemini API key is missing');
  }

  const contents = toContents(messages);

  const systemMessage = messages.find(m => m.role === 'system')?.content || '';

  const geminiTools =
    tools && tools.length
      ? [
          {
            functionDeclarations: tools.map(tool => ({
              name: tool.function.name,
              description: tool.function.description,
              parameters: stripUnsupportedSchemaKeys(tool.function.parameters)
            }))
          }
        ]
      : undefined;

  const body = {
    systemInstruction: {parts: [{text: systemMessage}]},
    contents,
    ...(geminiTools ? {tools: geminiTools} : {})
  };

  const response = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    {
      method: 'POST',
      headers: {'Content-Type': 'application/json', 'x-goog-api-key': apiKey},
      body: JSON.stringify(body),
      signal
    }
  );

  const data = await response.json();

  if (!response.ok) {
    const error = new Error(data?.error?.message || 'Gemini request failed');
    error.status = response.status;
    throw error;
  }

  const candidate = data?.candidates?.[0];
  const parts = candidate?.content?.parts || [];

  const text = parts
    .filter(part => part.text)
    .map(part => part.text)
    .join('');

  const functionCalls = parts
    .filter(part => part.functionCall)
    .map((part, index) => {
      const id = `gemini_call_${index}_${Date.now()}`;
      signatures.set(id, part.thoughtSignature || null);
      return {
        id,
        type: 'function',
        function: {
          name: part.functionCall.name,
          arguments: JSON.stringify(part.functionCall.args || {})
        }
      };
    });

  return {
    reply: text,
    toolCalls: functionCalls,
    raw: data
  };
}
