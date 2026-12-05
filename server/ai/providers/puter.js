import {init} from '@heyputer/puter.js/src/init.cjs';

// The Puter SDK touches localStorage, which makes Node print an
// ExperimentalWarning straight into the terminal UI. Drop only that one.
const printWarning = process.listeners('warning');
process.removeAllListeners('warning');
process.on('warning', warning => {
  if (warning.name === 'ExperimentalWarning' && /localStorage/.test(warning.message)) {
    return;
  }
  for (const listener of printWarning) {
    listener(warning);
  }
});

let puterInstance = null;

function getPuter() {
  if (!puterInstance) {
    const token = process.env.PUTER_AUTH_TOKEN;

    if (!token) {
      throw new Error('Puter auth token is missing');
    }

    puterInstance = init(token);
  }

  return puterInstance;
}

// The Puter SDK takes no abort signal, so a cancel or timeout rejects the
// wait instead and the late result is ignored.
function untilAborted(promise, signal) {
  if (!signal) {
    return promise;
  }
  return Promise.race([
    promise,
    new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(signal.reason);
      }
      signal.addEventListener('abort', () => reject(signal.reason), {once: true});
    })
  ]);
}

export async function generate({model, messages, tools, toolChoice, onText, signal}) {
  const puter = getPuter();

  if (!model) {
    throw new Error('Puter needs a model id. Set PUTER_MODEL in .env.');
  }

  const options = {model};

  if (tools && tools.length) {
    options.tools = tools;
    options.tool_choice = toolChoice || 'auto';
  }

  if (!onText) {
    const response = await untilAborted(puter.ai.chat(messages, options), signal);
    const message = response?.message || {};

    return {
      reply: message.content || '',
      toolCalls: message.tool_calls || [],
      raw: response
    };
  }

  options.stream = true;

  const stream = await untilAborted(puter.ai.chat(messages, options), signal);

  let reply = '';
  const toolCalls = [];

  for await (const part of stream) {
    if (signal?.aborted) {
      throw signal.reason;
    }

    if (part?.type === 'text' && part.text) {
      reply += part.text;
      onText(part.text);
    } else if (part?.type === 'tool_use') {
      toolCalls.push({
        id: part.id,
        type: 'function',
        function: {
          name: part.name,
          arguments: JSON.stringify(part.input || {})
        }
      });
    }
  }

  return {reply, toolCalls, raw: null};
}
