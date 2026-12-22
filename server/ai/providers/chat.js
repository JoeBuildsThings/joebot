// Chat completions in the OpenAI format, which OpenRouter, OpenAI, Groq,
// Gemini, Ollama and many others accept. The address, key and name come from
// server/config/endpoint.js. Returns {reply, toolCalls, raw, model} or throws
// an Error whose message is ready to show to the user.
import configured from '../../config/endpoint.js';

function headersFor(endpoint) {
  return {
    'Content-Type': 'application/json',
    ...(endpoint.key ? {Authorization: `Bearer ${endpoint.key}`} : {}),
    // OpenRouter's attribution headers. A localhost referer needs the title.
    ...(endpoint.openrouter
      ? {'HTTP-Referer': 'https://github.com/JoeBuildsThings/joebot', 'X-OpenRouter-Title': 'JOEBOT'}
      : {})
  };
}

function assertReady(endpoint) {
  if (endpoint.problem) {
    throw new Error(endpoint.problem);
  }
}

function resetTime(response) {
  const raw = Number(response?.headers?.get?.('x-ratelimit-reset'));
  if (!raw) {
    return '';
  }
  const at = new Date(raw);
  return ` It resets at ${at.toISOString().slice(11, 16)} UTC.`;
}

function describeOpenRouter(status, reason, response, metadata) {
  if (status === 402) {
    return 'OpenRouter reports a negative credit balance, which blocks free models too. Add credit at openrouter.ai/settings/credits.';
  }
  // A 429 that names an upstream provider means the model's shared free pool
  // is full for everyone, while the account itself still has requests left.
  if (status === 429 && (metadata?.provider_name || /upstream/.test(metadata?.limit_source || ''))) {
    return 'The model is busy at its provider right now. This is shared capacity, not your daily limit. Try again in a minute, or pick another model with /model.';
  }
  if (status === 429) {
    return `OpenRouter rate limit reached${reason}. Free models allow 20 requests a minute and 50 a day, or 1000 a day once you have bought 10 dollars of credit.${resetTime(response)}`;
  }
  return null;
}

// Turn an HTTP failure into one plain sentence: what happened and what to do.
export function describeFailure(status, detail, response, metadata, endpoint = configured) {
  const {name, keyName} = endpoint;
  const reason = detail ? ` (${detail})` : '';
  if (status === 401 || status === 403) {
    return endpoint.key
      ? `${name} rejected the API key. Check ${keyName} in .env.`
      : `${name} wants an API key. Add ${keyName} to .env.`;
  }
  const special = endpoint.openrouter ? describeOpenRouter(status, reason, response, metadata) : null;
  if (special) {
    return special;
  }
  if (status === 402) {
    return `${name} says this account has no credit left${reason}.`;
  }
  if (status === 404) {
    return `${name} could not find that model or address${reason}. Check the model and base address in .env.`;
  }
  if (status === 429) {
    return `${name} rate limit reached${reason}. Wait a little, or pick another model with /model.`;
  }
  if (status === 400) {
    return `${name} refused the request${reason}.`;
  }
  if (status >= 500) {
    return `${name} could not reach a model right now${reason}. Try again in a minute.`;
  }
  return `${name} request failed with status ${status}${reason}.`;
}

function failure(status, detail, response, metadata, endpoint) {
  const error = new Error(describeFailure(status, detail, response, metadata, endpoint));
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
async function send(url, options, endpoint) {
  try {
    return await fetch(url, options);
  } catch (error) {
    if (options.signal?.aborted) {
      throw error;
    }
    const code = error.cause?.code ? ` (${error.cause.code})` : '';
    const hint = endpoint.local ? 'Check that it is running.' : 'Check your internet connection and try again.';
    const failed = new Error(`Could not connect to ${endpoint.name}${code}. ${hint}`);
    failed.unreachable = true;
    throw failed;
  }
}

async function readStream(response, onText, endpoint) {
  const decoder = new TextDecoder();
  const calls = [];
  const open = new Map();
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
      throw failure(Number(event.error.code) || 502, shorten(event.error.message), null, event.error.metadata, endpoint);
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
      let slot = open.get(index);
      // Some services number every parallel call 0, so a new id is a new call.
      if (!slot || (piece.id && slot.id && piece.id !== slot.id)) {
        slot = {id: '', type: 'function', function: {name: '', arguments: ''}};
        open.set(index, slot);
        calls.push(slot);
      }
      if (piece.id) {
        slot.id = piece.id;
      }
      // Gemini puts a signature here and wants it back with the tool result.
      if (piece.extra_content) {
        slot.extra_content = piece.extra_content;
      }
      if (piece.function?.name && !slot.function.name) {
        slot.function.name = piece.function.name;
      }
      if (piece.function?.arguments) {
        slot.function.arguments += piece.function.arguments;
      }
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

// Strict services refuse fields outside the OpenAI format, and a tool result
// is matched by its id, so its name is only sent to OpenRouter.
function portable(messages) {
  return messages.map(message => {
    if (message.role !== 'tool' || message.name === undefined) {
      return message;
    }
    const {name, ...rest} = message;
    return rest;
  });
}

export async function generate({models, model, messages, tools, toolChoice, onText, signal, endpoint = configured}) {
  assertReady(endpoint);
  const list = models?.length ? models : [model];

  // OpenRouter bills any model id without :free, and bills a paid fallback at
  // its own price, so spending credit there has to be switched on.
  const paid = endpoint.openrouter && !endpoint.allowPaid && list.find(id => !String(id).endsWith(':free'));
  if (paid) {
    throw new Error(`${paid} is not a free model and would cost credit. Use a model id that ends in :free, or set JOEBOT_ALLOW_PAID=1 in .env to allow paid models.`);
  }

  const stream = typeof onText === 'function';
  const body = {
    model: list[0],
    // Only OpenRouter takes the whole list; the router does it for the others.
    ...(endpoint.openrouter && list.length > 1 ? {models: list} : {}),
    messages: endpoint.openrouter ? messages : portable(messages),
    ...(stream ? {stream: true} : {}),
    ...(tools?.length ? {tools} : {}),
    ...(tools?.length && toolChoice ? {tool_choice: toolChoice} : {})
  };

  const response = await send(`${endpoint.base}/chat/completions`, {
    method: 'POST',
    headers: headersFor(endpoint),
    body: JSON.stringify(body),
    signal
  }, endpoint);

  if (!response.ok) {
    const text = await response.text().catch(() => '');
    let detail = shorten(text);
    let metadata = null;
    try {
      const parsed = JSON.parse(text)?.error;
      detail = shorten(parsed?.message || (typeof parsed === 'string' ? parsed : '')) || detail;
      metadata = parsed?.metadata || null;
    } catch {}
    throw failure(response.status, detail, response, metadata, endpoint);
  }

  // Some services ignore stream and answer in one piece, so trust the reply.
  const whole = /application\/json/i.test(response.headers?.get?.('content-type') || '');
  if (stream && response.body && !whole) {
    return readStream(response, onText, endpoint);
  }

  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {}
  if (!data) {
    throw failure(502, 'the reply was not valid JSON', null, null, endpoint);
  }
  if (data.error) {
    throw failure(Number(data.error.code) || 502, shorten(data.error.message), null, data.error.metadata, endpoint);
  }
  const message = data.choices?.[0]?.message || {};
  if (stream && message.content) {
    onText(message.content);
  }
  return {
    reply: message.content || '',
    toolCalls: withIds(message.tool_calls || []),
    raw: data,
    model: data.model || list[0]
  };
}

// Free model quota for an OpenRouter key: {used, limit, remaining}, or null
// when OpenRouter does not apply the free tier limit to this account. Other
// services have no shared way to ask, so they return {unsupported: true}.
export async function quota({signal, endpoint = configured} = {}) {
  assertReady(endpoint);
  if (!endpoint.openrouter) {
    return {unsupported: true, name: endpoint.name};
  }
  const response = await send(`${endpoint.base}/key`, {headers: headersFor(endpoint), signal}, endpoint);
  if (!response.ok) {
    throw failure(response.status, shorten(await response.text().catch(() => '')), response, null, endpoint);
  }
  const data = (await response.json())?.data || {};
  return data.free_model_daily_requests || null;
}

// Model ids the service offers, for npm run setup.
export async function available({signal, endpoint = configured} = {}) {
  const response = await send(`${endpoint.base}/models`, {headers: headersFor(endpoint), signal}, endpoint);
  if (!response.ok) {
    throw failure(response.status, shorten(await response.text().catch(() => '')), response, null, endpoint);
  }
  const data = await response.json();
  return (Array.isArray(data) ? data : data?.data || []).map(item => item?.id).filter(id => typeof id === 'string');
}
