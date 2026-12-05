import models, {isConfigured} from '../config/models.js';
import personality from './personality.js';
import {environmentBlock} from '../platform.js';
import * as profileMemory from './profileMemory.js';
import {skillsBlock} from './skills.js';
import {instructionsBlock} from './instructions.js';
import {estimateTokens, fitMessages} from './context.js';

import * as gemini from './providers/gemini.js';
import * as groq from './providers/groq.js';
import * as puter from './providers/puter.js';
import * as openrouter from './providers/openrouter.js';
import * as xai from './providers/xai.js';

const providers = {gemini, groq, openrouter, puter, xai};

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

function runtimeBlock(candidate) {
  return `RUNTIME\nYou are running on provider ${candidate.provider}, model ${candidate.model}. If asked which model or provider you are, say exactly this. If a provider fails, JOEBOT falls back to the next one in its list, so this can change between replies.`;
}

function buildSystemPrompt(systemAddition = '', candidate) {
  const parts = [personality, environmentBlock(), runtimeBlock(candidate), buildMemoryBlock(), skillsBlock(), systemAddition, instructionsBlock()];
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
    throw new Error(`Provider contract violation: ${providerName}.generate() returned no result`);
  }

  const hasToolCalls = Array.isArray(result.toolCalls) && result.toolCalls.length > 0;
  const hasReply = typeof result.reply === 'string' && result.reply.trim() !== '';

  if (!hasReply && !hasToolCalls) {
    throw new Error(
      `Provider contract violation: ${providerName}.generate() returned neither a reply nor tool calls`
    );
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
  prefer = null
}) {
  const failures = [];
  const unconfigured = [];

  for (const candidate of orderCandidates(prefer)) {
    const provider = providers[candidate.provider];

    if (!provider) {
      continue;
    }

    // No key is a setup choice, not a failure, so it is skipped quietly and
    // only named if every provider fails.
    if (!isConfigured(candidate)) {
      unconfigured.push(candidate.provider);
      continue;
    }

    const systemPrompt = buildSystemPrompt(systemAddition, candidate);
    const fixedTokens = estimateTokens(systemPrompt) + estimateTokens(JSON.stringify(tools || []));

    const budget = Math.max(500, (candidate.inputTokens || 30000) - fixedTokens);
    const finalMessages = [{role: 'system', content: systemPrompt}, ...fitMessages(messages, budget)];

    let streamed = false;

    const wrapped = onText
      ? chunk => {
          streamed = true;
          onText(chunk);
        }
      : undefined;

    if (signal?.aborted) {
      throw abortError();
    }

    const timeout = AbortSignal.timeout(candidate.timeoutMs || TIMEOUT_MS);
    const callSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;

    try {
      if (debug) {
        console.log(`[JOEBOT DEBUG] Trying ${candidate.provider}/${candidate.model}`);
      }

      const result = await provider.generate({
        model: candidate.model,
        messages: finalMessages,
        tools,
        toolChoice,
        onText: wrapped,
        signal: callSignal
      });

      assertValidProviderResult(result, candidate.provider);

      return {
        reply: result.reply || '',
        toolCalls: result.toolCalls || [],
        raw: result.raw || null,
        provider: candidate.provider,
        model: candidate.model,
        failures: [...failures]
      };
    } catch (error) {
      if (signal?.aborted) {
        throw abortError();
      }

      const message = timeout.aborted
        ? `timed out after ${Math.round((candidate.timeoutMs || TIMEOUT_MS) / 1000)}s`
        : String(error.message);
      failures.push(`${candidate.provider}: ${message}`);

      if (debug) {
        console.log(`[JOEBOT DEBUG] ${candidate.provider}/${candidate.model} failed: ${error.message}`);
      }

      if (streamed && onReset) {
        onReset();
      }
    }
  }

  const missing = [...new Set(unconfigured)];
  const detail = [...failures, ...(missing.length ? [`no key set for ${missing.join(', ')}`] : [])];
  const error = new Error('All JOEBOT providers failed. ' + detail.join(' | '));
  error.code = 'ALL_PROVIDERS_FAILED';
  throw error;
}
