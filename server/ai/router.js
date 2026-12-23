import models from '../config/models.js';
import personality from './personality.js';
import {environmentBlock} from '../platform.js';
import {memoryBlock} from './memory.js';
import {skillsBlock} from './skills.js';
import {instructionsBlock} from './instructions.js';
import {estimateTokens, fitMessages} from './context.js';

import endpoint from '../config/endpoint.js';
import * as chat from './providers/chat.js';

const TIMEOUT_MS = Number(process.env.JOEBOT_TIMEOUT_MS) || 90000;
// How often to try again when every model is busy. A failed try can count
// against a free daily limit, so there are few of them.
const RETRIES = /^\d+$/.test(process.env.JOEBOT_RETRIES || '') ? Math.min(5, Number(process.env.JOEBOT_RETRIES)) : 2;
const WAITS_MS = [3000, 10000, 20000];
const LONGEST_WAIT_MS = 60000;

function abortError() {
  const error = new Error('Request cancelled.');
  error.name = 'AbortError';
  return error;
}

// Milliseconds to wait before trying again, or null when trying again soon
// cannot help.
function retryWait(error, tries) {
  const passing = [408, 429].includes(error.status) || error.status >= 500 || (error.unreachable && !endpoint.local);
  if (!passing || error.lasting || tries >= RETRIES) {
    return null;
  }
  const wait = error.waitMs ?? WAITS_MS[Math.min(tries, WAITS_MS.length - 1)];
  return wait <= LONGEST_WAIT_MS ? wait : null;
}

function pause(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const stop = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', stop);
      resolve();
    }, ms);
    signal?.addEventListener('abort', stop, {once: true});
  });
}

function runtimeBlock(list) {
  const [first, ...rest] = list.map(item => item.model);
  const fallback = rest.length
    ? ` If it is busy or down, the next model in this list answers instead: ${rest.join(', ')}.`
    : '';
  return `RUNTIME\nYou run on ${endpoint.name}, model ${first}.${fallback} If asked which model you are, say this.`;
}

function buildSystemPrompt(systemAddition = '', list, projectMemory) {
  const parts = [personality, environmentBlock(), runtimeBlock(list), memoryBlock({project: projectMemory}), skillsBlock(), systemAddition, instructionsBlock()];
  return parts.filter(Boolean).join('\n\n');
}

export function listModels() {
  return models.all.map(({provider, model}) => ({provider, model}));
}

function orderCandidates(prefer) {
  if (!prefer) {
    return models.all;
  }
  const first = models.all.filter(item => item.provider === prefer.provider && item.model === prefer.model);
  return [...first, ...models.all.filter(item => !first.includes(item))];
}

function assertValidProviderResult(result, providerName) {
  if (!result) {
    throw new Error(`${providerName} returned no result.`);
  }

  const hasToolCalls = Array.isArray(result.toolCalls) && result.toolCalls.length > 0;
  const hasReply = typeof result.reply === 'string' && result.reply.trim() !== '';

  if (!hasReply && !hasToolCalls && result.cutOff) {
    throw new Error(`${providerName} reached its length limit before writing an answer. Ask for something smaller, or switch model with /model.`);
  }
  if (!hasReply && !hasToolCalls) {
    throw new Error(`${providerName} returned an empty reply. Try again, or switch model with /model.`);
  }
}

export async function generate({
  messages = [],
  debug = false,
  systemAddition = '',
  tools = [],
  toolChoice = 'auto',
  onText = null,
  onReset = null,
  onWait = null,
  signal = null,
  prefer = null,
  exact = false,
  projectMemory = true
}) {
  // exact sends only the preferred model, with no fallback, for health checks.
  const list = exact && prefer ? models.all.filter(item => item.model === prefer.model) : orderCandidates(prefer);
  if (!list.length) {
    throw new Error(`${prefer?.model} is not in the model list.`);
  }
  const systemPrompt = buildSystemPrompt(systemAddition, list, projectMemory);
  const fixedTokens = estimateTokens(systemPrompt) + estimateTokens(JSON.stringify(tools || []));
  const inputTokens = Math.min(...list.map(item => item.inputTokens || 30000));
  const budget = Math.max(500, inputTokens - fixedTokens);
  const finalMessages = [{role: 'system', content: systemPrompt}, ...fitMessages(messages, budget)];

  if (signal?.aborted) {
    throw abortError();
  }

  let timeout;
  let callSignal;
  let streamed = false;
  const wrapped = onText
    ? chunk => {
        streamed = true;
        onText(chunk);
      }
    : undefined;

  // OpenRouter moves down the list itself in one request. Any other service
  // takes one model at a time, so JOEBOT moves down the list here.
  const ids = list.map(item => item.model);
  const attempts = endpoint.openrouter ? [ids] : ids.map(id => [id]);

  if (debug) {
    console.log(`[JOEBOT DEBUG] ${endpoint.name} models ${ids.join(', ')}`);
  }

  // One pass over the models, with its own time limit.
  async function attempt() {
    timeout = AbortSignal.timeout(TIMEOUT_MS);
    callSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    for (const [index, models] of attempts.entries()) {
      try {
        const result = await chat.generate({
          models,
          messages: finalMessages,
          tools,
          toolChoice,
          onText: wrapped,
          signal: callSignal
        });
        assertValidProviderResult(result, endpoint.name);
        return {result, asked: models[0]};
      } catch (error) {
        const busy = [404, 408, 429].includes(error.status) || error.status >= 500;
        if (!busy || index === attempts.length - 1 || callSignal.aborted) {
          throw error;
        }
        if (streamed && onReset) {
          onReset();
        }
        streamed = false;
      }
    }
  }

  async function persist() {
    for (let tries = 0; ; tries++) {
      try {
        return await attempt();
      } catch (error) {
        const wait = exact || callSignal.aborted ? null : retryWait(error, tries);
        if (wait === null) {
          throw error;
        }
        if (streamed && onReset) {
          onReset();
        }
        streamed = false;
        onWait?.({seconds: Math.max(1, Math.ceil(wait / 1000)), status: error.status});
        await pause(wait, signal);
      }
    }
  }

  try {
    const {result, asked} = await persist();

    // Services often answer with a dated or renamed id, so outside OpenRouter
    // the id that was asked for is the reliable one.
    const answered = endpoint.openrouter ? result.model || asked : asked;
    return {
      reply: result.reply || '',
      toolCalls: result.toolCalls || [],
      raw: result.raw || null,
      thinking: result.thinking || null,
      cutOff: Boolean(result.cutOff),
      provider: endpoint.name,
      model: answered,
      // Set when a model other than the first one answered.
      skipped: answered === list[0].model ? null : list[0].model
    };
  } catch (error) {
    if (signal?.aborted) {
      throw abortError();
    }
    if (streamed && onReset) {
      onReset();
    }
    const message = timeout?.aborted
      ? `${endpoint.name} did not answer within ${Math.round(TIMEOUT_MS / 1000)} seconds. Try again, or raise JOEBOT_TIMEOUT_MS.`
      : String(error.message);
    if (debug) {
      console.log(`[JOEBOT DEBUG] ${endpoint.name} failed: ${error.message}`);
    }
    const failure = new Error(message);
    failure.code = 'MODEL_FAILED';
    failure.status = error.status;
    throw failure;
  }
}

// Free model requests left today, through the router like every model call.
export function quota(options) {
  return chat.quota(options);
}
