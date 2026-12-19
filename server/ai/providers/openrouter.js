// OpenRouter chat completions, the only model provider JOEBOT uses.
// Returns {reply, toolCalls, raw, model} or throws an Error whose message is
// ready to show to the user.

const BASE = 'https://openrouter.ai/api/v1';

const HEADERS = {
  'Content-Type': 'application/json',
  // Attribution headers. A localhost referer needs the title to be tracked.
  'HTTP-Referer': 'https://github.com/JoeBuildsThings/joebot',
  'X-OpenRouter-Title': 'JOEBOT'
};

function apiKey() {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) {
    throw new Error('OPENROUTER_API_KEY is not set. Create a key at openrouter.ai/keys, add it to .env, and restart JOEBOT.');
  }
  return key;
}

function resetTime(response) {
  const raw = Number(response.headers?.get?.('x-ratelimit-reset'));
  if (!raw) {
    return '';
  }
  const at = new Date(raw);
  return ` It resets at ${at.toISOString().slice(11, 16)} UTC.`;
}

// Turn an HTTP failure into one plain sentence: what happened and what to do.
export function describeFailure(status, detail, response, metadata) {
  const reason = detail ? ` (${detail})` : '';
  if (status === 401) {
    return 'OpenRouter rejected the API key. Check OPENROUTER_API_KEY in .env.';
  }
  if (status === 402) {
    return 'OpenRouter reports a negative credit balance, which blocks free models too. Add credit at openrouter.ai/settings/credits.';
  }
  // A 429 that names an upstream provider means the model's shared free pool
  // is full for everyone, while the account itself still has requests left.
  if (status === 429 && (metadata?.provider_name || /upstream/.test(metadata?.limit_source || ''))) {
    return 'The free model is busy at its provider right now. This is shared capacity, not your daily limit. Try again in a minute, or pick another model with /model.';
  }
  if (status === 429) {
    return `OpenRouter rate limit reached${reason}. Free models allow 20 requests a minute and 50 a day, or 1000 a day once you have bought 10 dollars of credit.${resetTime(response)}`;
  }
  if (status === 400) {
    return `OpenRouter refused the request${reason}.`;
  }
  if (status >= 500) {
    return `OpenRouter could not reach a model right now${reason}. Try again in a minute.`;
  }
  return `OpenRouter request failed with status ${status}${reason}.`;
}

function failure(status, detail, response, metadata) {
  const error = new Error(describeFailure(status, detail, response, metadata));
  error.status = status;
  return error;
}

function shorten(text) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, 200);
}

// A streamed or relayed tool call can arrive without an id, which breaks the
// next request that answers it, so give it one.
function withIds(calls) {
  return calls
    .filter(call => call && call.function?.name)
    .map((call, index) => (call.id ? call : {...call, id: `call_${index}_${Date.now()}`}));
}

// fetch only says "fetch failed" when the network is down; say what that
// means. Cancels and timeouts pass through untouched for the router.
async function send(url, options) {
  try {
    return await fetch(url, options);
  } catch (error) {
    if (options.signal?.aborted) {
      throw error;
    }
    const code = error.cause?.code ? ` (${error.cause.code})` : '';
    throw new Error(`Could not connect to OpenRouter${code}. Check your internet connection and try again.`);
  }
}

async function readStream(response, onText) {
  const decoder = new TextDecoder();
  const calls = [];
  let reply = '';
  let model = null;
  let usage = null;
  let pending = '';

  const handle = line => {
    // Lines starting with a colon are keep alive comments such as
    // ": OPENROUTER PROCESSING". JSON.parse would throw on them.
    if (!line.startsWith('data:')) {
      return;
    }
    const payload = line.slice(5).trim();
    if (!payload || payload === '[DONE]') {
      return;
    }
    let event;
    try {
      event = JSON.parse(payload);
    } catch {
      return;
    }
    // Errors after the 200 status arrive as a chunk with a top level error.
    if (event.error) {
      throw failure(Number(event.error.code) || 502, shorten(event.error.message), null, event.error.metadata);
    }
    model = event.model || model;
    usage = event.usage || usage;
    const delta = event.choices?.[0]?.delta;
    if (!delta) {
      return;
    }
    if (delta.content) {
      reply += delta.content;
      onText(delta.content);
    }
    for (const piece of delta.tool_calls || []) {
      const index = piece.index ?? 0;
      const slot = calls[index] || {id: '', type: 'function', function: {name: '', arguments: ''}};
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
  };

  for await (const chunk of response.body) {
    pending += decoder.decode(chunk, {stream: true});
    const lines = pending.split('\n');
    pending = lines.pop();
    for (const line of lines) {
      handle(line.trim());
    }
  }
  handle(pending.trim());

  return {reply, toolCalls: withIds(calls), raw: usage ? {usage} : null, model};
}

export async function generate({models, model, messages, tools, toolChoice, onText, signal}) {
  const key = apiKey();
  const list = models?.length ? models : [model];

  // Free tier only: a model id without :free is billed per token, and a paid
  // fallback would be billed at its own price.
  const paid = list.find(id => !String(id).endsWith(':free'));
  if (paid) {
    throw new Error(`${paid} is not a free model and would cost credit. Use model ids that end in :free.`);
  }

  const stream = typeof onText === 'function';
  const body = {
    model: list[0],
    ...(list.length > 1 ? {models: list} : {}),
    messages,
    ...(stream ? {stream: true} : {}),
    ...(tools?.length ? {tools} : {}),
    ...(tools?.length && toolChoice ? {tool_choice: toolChoice} : {})
  };

  const response = await send(`${BASE}/chat/completions`, {
    method: 'POST',
    headers: {...HEADERS, Authorization: `Bearer ${key}`},
    body: JSON.stringify(body),
    signal
  });

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    let detail = shorten(text);
    let metadata = null;
    try {
      const parsed = JSON.parse(text)?.error;
      detail = shorten(parsed?.message) || detail;
      metadata = parsed?.metadata || null;
    } catch {}
    throw failure(response.status, detail, response, metadata);
  }

  if (stream && response.body) {
    return readStream(response, onText);
  }

  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {}
  if (!data) {
    throw failure(502, 'the reply was not valid JSON');
  }
  if (data.error) {
    throw failure(Number(data.error.code) || 502, shorten(data.error.message), null, data.error.metadata);
  }
  const message = data.choices?.[0]?.message || {};
  return {
    reply: message.content || '',
    toolCalls: withIds(message.tool_calls || []),
    raw: data,
    model: data.model || list[0]
  };
}

// Free model quota for the current key: {used, limit, remaining} or null
// when OpenRouter does not apply the free tier limit to this account.
export async function quota({signal} = {}) {
  const response = await send(`${BASE}/key`, {
    headers: {...HEADERS, Authorization: `Bearer ${apiKey()}`},
    signal
  });
  if (!response.ok) {
    throw failure(response.status, shorten(await response.text().catch(() => '')), response);
  }
  const data = (await response.json())?.data || {};
  return data.free_model_daily_requests || null;
}
