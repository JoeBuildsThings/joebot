import models from '../config/models.js';
import personality from './personality.js';
import {environmentBlock} from '../platform.js';
import * as profileMemory from './profileMemory.js';
import {skillsBlock} from './skills.js';
import {estimateTokens, fitMessages} from './context.js';

import * as gemini from './providers/gemini.js';
import * as groq from './providers/groq.js';
import * as puter from './providers/puter.js';
import * as openrouter from './providers/openrouter.js';

const providers = {gemini, groq, openrouter, puter};

function buildMemoryBlock() {
  const memories = profileMemory.getMemories();

  if (!memories.length) {
    return '';
  }

  const list = memories.map(item => `* ${item}`).join('\n');

  return `PERSONAL MEMORY\n${list}`;
}

function buildSystemPrompt(systemAddition = '') {
  const parts = [personality, environmentBlock(), buildMemoryBlock(), skillsBlock(), systemAddition];
  return parts.filter(Boolean).join('\n\n');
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
  onReset = null
}) {
  const systemPrompt = buildSystemPrompt(systemAddition);
  const fixedTokens = estimateTokens(systemPrompt) + estimateTokens(JSON.stringify(tools || []));

  const failures = [];

  for (const candidate of models.all) {
    const provider = providers[candidate.provider];

    if (!provider) {
      continue;
    }

    const budget = Math.max(500, (candidate.inputTokens || 30000) - fixedTokens);
    const finalMessages = [{role: 'system', content: systemPrompt}, ...fitMessages(messages, budget)];

    let streamed = false;

    const wrapped = onText
      ? chunk => {
          streamed = true;
          onText(chunk);
        }
      : undefined;

    try {
      if (debug) {
        console.log(`[JOEBOT DEBUG] Trying ${candidate.provider}/${candidate.model}`);
      }

      const result = await provider.generate({
        model: candidate.model,
        messages: finalMessages,
        tools,
        toolChoice,
        onText: wrapped
      });

      assertValidProviderResult(result, candidate.provider);

      return {
        reply: result.reply || '',
        toolCalls: result.toolCalls || [],
        raw: result.raw || null,
        provider: candidate.provider,
        model: candidate.model
      };
    } catch (error) {
      failures.push(`${candidate.provider}: ${String(error.message)}`);

      if (debug) {
        console.log(`[JOEBOT DEBUG] ${candidate.provider}/${candidate.model} failed: ${error.message}`);
      }

      if (streamed && onReset) {
        onReset();
      }
    }
  }

  const error = new Error('All JOEBOT providers failed. ' + failures.join(' | '));
  error.code = 'ALL_PROVIDERS_FAILED';
  throw error;
}
