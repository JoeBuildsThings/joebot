import models from '../config/models.js';
import personality from './personality.js';
import {environmentBlock} from '../platform.js';
import * as profileMemory from './profileMemory.js';
import {skillsBlock} from './skills.js';
import {instructionsBlock} from './instructions.js';
import {estimateTokens, fitMessages} from './context.js';

import endpoint from '../config/endpoint.js';
import * as chat from './providers/chat.js';

const TIMEOUT_MS = Number(process.env.JOEBOT_TIMEOUT_MS) || 90000;

function abortError() {
  const error = new Error('Request cancelled.');
  error.name = 'AbortError';
  return error;
}

function buildMemoryBlock() {
  const memories = profileMemory.getMemories();

  if (!memories.length) {
    return '';
  }

  const list = memories.map(item => `* ${item}`).join('\n');

  return `PERSONAL MEMORY\n${list}`;
}

function runtimeBlock(list) {
  const [first, ...rest] = list.map(item => item.model);
  const fallback = rest.length
    ? ` If it is busy or down, the next model in this list answers instead: ${rest.join(', ')}.`
    : '';
  return `RUNTIME\nYou run on ${endpoint.name}, model ${first}.${fallback} If asked which model you are, say this.`;
}

function buildSystemPrompt(systemAddition = '', list) {
  const parts = [personality, environmentBlock(), runtimeBlock(list), buildMemoryBlock(), skillsBlock(), systemAddition, instructionsBlock()];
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
  signal = null,
  prefer = null,
  exact = false
}) {
  // exact sends only the preferred model, with no fallback, for health checks.
  const list = exact && prefer ? models.all.filter(item => item.model === prefer.model) : orderCandidates(prefer);
  if (!list.length) {
    throw new Error(`${prefer?.model} is not in the model list.`);
  }
  const systemPrompt = buildSystemPrompt(systemAddition, list);
  const fixedTokens = estimateTokens(systemPrompt) + estimateTokens(JSON.stringify(tools || []));
  const inputTokens = Math.min(...list.map(item => item.inputTokens || 30000));
  const budget = Math.max(500, inputTokens - fixedTokens);
  const finalMessages = [{role: 'system', content: systemPrompt}, ...fitMessages(messages, budget)];

  if (signal?.aborted) {
    throw abortError();
  }

  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const callSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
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

  async function attempt() {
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

  try {
    const {result, asked} = await attempt();

    // Services often answer with a dated or renamed id, so outside OpenRouter
    // the id that was asked for is the reliable one.
    const answered = endpoint.openrouter ? result.model || asked : asked;
    return {
      reply: result.reply || '',
      toolCalls: result.toolCalls || [],
      raw: result.raw || null,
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
    const message = timeout.aborted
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
