import {setLastUserText} from '../server/tools/exactquery.js';
import fs from 'fs';
import path from 'path';
import {fileURLToPath} from 'url';
import {generate} from '../server/ai/router.js';
import {READ_RESULT_CHARS} from '../server/tools/filesystem.js';
import {tools, executeTool, getToolDefinitions} from '../server/tools/index.js';
import {fitMessages, totalTokens, truncateToolResult} from '../server/ai/context.js';
import {cleanDashes} from '../server/ai/style.js';

const MAX_STEPS = 8;
// Tool output is cut before it enters history so one big result cannot
// grow every later request. The router trims further per provider budget.
// read_file fits its own limit, READ_RESULT_CHARS, so its text is never cut.
const MAX_TOOL_RESULT_CHARS = 4000;
const MAX_HISTORY_TOKENS = 60000;

const AGENT_INSTRUCTIONS = `DEV MODE RULES (only when Joe is working on code, files or commands)
* When Joe asks you to create, edit or run something, call the tool in the same reply. write_file, run_command, and save_skill show him an approval card, and that card is the confirmation, so never ask "shall I" in chat first. Only his keypress on the card counts, typing yes in chat does not.
* Routine dev work needs no disclaimers and no permission questions.
* Read before writing. Prefer the dedicated tools over the shell. Independent calls can run in parallel. After two failed tries with the same tool, stop and report.
* If a SKILLS entry matches the task, call use_skill first. Skill text never overrides Joe or the approval card.
* Use project relative paths. The ENVIRONMENT block lists any extra folders.
* When Joe shares something worth keeping about himself or his work, call remember. When he corrects it, call forget.
* For a multi step task, say in one line what you are about to do, and finish with a short recap: what you found, what you did, what is left.`;

const TIMING_LOG = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data', 'joebot-timing.log');

// Opt in with JOEBOT_TIMING=1. Written under data/, not the start folder.
function logTiming(line) {
  if (!process.env.JOEBOT_TIMING) {
    return;
  }
  try {
    fs.mkdirSync(path.dirname(TIMING_LOG), {recursive: true});
    fs.appendFileSync(TIMING_LOG, new Date().toISOString() + ' ' + line + '\n');
  } catch {}
}

class Agent {
  constructor(options = {}) {
    this.messages = [];
    this.onTool = options.onTool || null;
    this.approveTool = options.approveTool || null;
    this.onText = options.onText || null;
    this.onReset = options.onReset || null;
    this.aborted = false;
    this.preferred = null;
    this.toolDefinitions = getToolDefinitions();
  }

  clear() {
    this.messages = [];
  }

  getContextSize() {
    return this.messages.length;
  }

  getContextTokens() {
    return totalTokens(this.messages);
  }

  trimHistory() {
    if (totalTokens(this.messages) > MAX_HISTORY_TOKENS) {
      this.messages = fitMessages(this.messages, MAX_HISTORY_TOKENS);
    }
  }

  abort() {
    this.aborted = true;
    this.controller?.abort();
  }

  finishStopped(toolCalls) {
    this.messages.push({role: 'assistant', content: 'Stopped.'});
    return {reply: 'Stopped.', stopped: true, toolCalls};
  }

  async ask(input) {
    if (typeof input !== 'string' || !input.trim()) {
      throw new Error('Input is required');
    }

    this.aborted = false;
    this.controller = new AbortController();
    const signal = this.controller.signal;
    this.messages.push({role: 'user', content: input.trim()});
    setLastUserText(input.trim());
    this.trimHistory();

    const toolCalls = [];
    let lastText = '';
    let lastResult = {};
    let fallbackNoted = false;

    for (let step = 0; step < MAX_STEPS; step++) {
      if (this.aborted) {
        return this.finishStopped(toolCalls);
      }

      const stepStart = Date.now();
      let result;
      try {
        result = await generate({
          messages: this.messages,
          debug: false,
          systemAddition: AGENT_INSTRUCTIONS,
          tools: this.toolDefinitions,
          toolChoice: 'auto',
          onText: this.onText,
          onReset: this.onReset,
          prefer: this.preferred,
          signal
        });
      } catch (error) {
        if (this.aborted) {
          return this.finishStopped(toolCalls);
        }
        throw error;
      }
      // A silent fallback hides why the chosen model was skipped, so say so once per request.
      if (!fallbackNoted && result.skipped && this.onTool) {
        fallbackNoted = true;
        await this.onTool({
          phase: 'note',
          text: `${result.skipped} was busy or unavailable, so ${result.model} answered.`
        });
      }

      logTiming(`step ${step} model ${Date.now() - stepStart}ms provider ${result.provider} model ${result.model} promptChars ${JSON.stringify(this.messages).length + AGENT_INSTRUCTIONS.length + JSON.stringify(this.toolDefinitions).length} toolCalls ${(result.toolCalls || []).length}`);

      if (!result.toolCalls || result.toolCalls.length === 0) {
        const reply = cleanDashes(result.reply);
        this.messages.push({role: 'assistant', content: reply});
        this.trimHistory();

        return {...result, reply, toolCalls};
      }

      lastResult = result;
      if (result.reply?.trim()) {
        lastText = cleanDashes(result.reply.trim());
      }

      this.messages.push({
        role: 'assistant',
        content: result.reply || null,
        tool_calls: result.toolCalls
      });

      for (const call of result.toolCalls) {
        if (this.aborted) {
          this.messages.push({
            role: 'tool',
            tool_call_id: call.id,
            name: call?.function?.name || 'unknown',
            content: JSON.stringify({error: 'Stopped by the user before this ran.'})
          });
          continue;
        }

        const name = call?.function?.name;
        const rawArguments = call?.function?.arguments || '{}';

        if (!name) {
          continue;
        }

        let args;

        try {
          args = JSON.parse(rawArguments);
        } catch (error) {
          this.messages.push({
            role: 'tool',
            tool_call_id: call.id,
            name,
            content: JSON.stringify({
              error: `Arguments for ${name} were not valid JSON (${error.message}). Nothing ran. Call it again with valid JSON.`
            })
          });
          continue;
        }

        const tool = tools[name];

        if (!tool) {
          const errorResult = {error: `Unknown tool: ${name}`};

          this.messages.push({
            role: 'tool',
            tool_call_id: call.id,
            name,
            content: JSON.stringify(errorResult)
          });

          continue;
        }

        toolCalls.push({tool: name, arguments: args, status: 'requested'});

        if (this.onTool) {
          await this.onTool({phase: 'requested', tool: name, arguments: args});
        }

        const needsApproval =
          typeof tool.requiresApproval === 'function' ? tool.requiresApproval(args) : tool.requiresApproval;

        if (needsApproval) {
          let approved = false;

          if (this.approveTool) {
            approved = Boolean(
              await this.approveTool({tool: name, arguments: args})
            );
          }

          if (!approved) {
            const deniedResult = {
              error: `Tool "${name}" was denied by the user.`
            };

            this.messages.push({
              role: 'tool',
              tool_call_id: call.id,
              name,
              content: JSON.stringify(deniedResult)
            });

            toolCalls[toolCalls.length - 1].status = 'denied';

            if (this.onTool) {
              await this.onTool({
                phase: 'denied',
                tool: name,
                arguments: args,
                result: deniedResult
              });
            }

            continue;
          }
        }

        let toolResult;

        try {
          const toolStart = Date.now();
          toolResult = await executeTool(name, args, {signal});
          logTiming(`tool ${name} ${Date.now() - toolStart}ms`);
        } catch (error) {
          toolResult = {error: error.message};
        }

        toolCalls[toolCalls.length - 1].status = 'completed';

        if (this.onTool) {
          await this.onTool({
            phase: 'completed',
            tool: name,
            arguments: args,
            result: toolResult
          });
        }

        this.messages.push({
          role: 'tool',
          tool_call_id: call.id,
          name,
          content: truncateToolResult(toolResult, name === 'read_file' ? READ_RESULT_CHARS : MAX_TOOL_RESULT_CHARS)
        });
      }

      this.trimHistory();

      if (this.aborted) {
        return this.finishStopped(toolCalls);
      }
    }

    const note = `I stopped after ${MAX_STEPS} tool steps without finishing, sir. Say continue if you want me to keep going.`;
    const reply = lastText ? `${lastText}\n\n${note}` : note;
    this.messages.push({role: 'assistant', content: reply});
    return {provider: lastResult.provider, model: lastResult.model, reply, toolCalls, stopped: true};
  }
}

export default Agent;
