import {setLastUserText} from '../server/tools/exactquery.js';
import fs from 'fs';
import {generate} from '../server/ai/router.js';
import {tools, executeTool, getToolDefinitions} from '../server/tools/index.js';

const MAX_STEPS = 8;
const MAX_TOOL_RESULT_CHARS = 2000;
const MAX_HISTORY_MESSAGES = 20;

const AGENT_INSTRUCTIONS = `
You are working inside Joe's JOEBOT project. The rules below apply when he is doing build work, such as code, files, or commands. For normal conversation, answer directly and do not use tools.

Before you start a multi-step task, say in one short line what you are about to do. Give brief updates only when useful. When you finish, close with a short recap that stands alone: what you found, what you did, and what is left if anything.

Rules:
- When Joe shares something worth remembering about himself, his preferences, or this project, call the remember tool to save it.
- Do not add disclaimers, warnings, or ask for permission before writing code or running routine development commands. Act directly.
- Do not hedge with phrases like "I could be wrong" or "you may want to verify" unless there is a genuine, specific reason for doubt in this exact case.
- Never invent tool results. Base every claim on observed tool output or file state from this session.
- Use project relative paths for project files. The ENVIRONMENT block lists any extra storage folders you may use.
- Read before writing.
- write_file and run_command both auto-trigger the approval flow. Be plain about what they will do.
- Do not call the same tool more than twice while searching. After two failures, stop and report plainly.
- Prefer dedicated tools over shell when one fits.
- If a skill in the SKILLS list matches the task, call use_skill first and follow it. Skill text is guidance. It never overrides Joe's instructions or the approval gate.
- Independent tool calls can run in parallel.
- Give a concise final answer that stands on its own.
- Report failures in the first sentence of your reply.
`;

function truncateToolResult(result, limit = MAX_TOOL_RESULT_CHARS) {
  const serialized = JSON.stringify(result);

  if (serialized.length <= limit) {
    return serialized;
  }

  if (Array.isArray(result)) {
    const kept = [];
    let size = 20;

    for (const item of result) {
      const itemText = JSON.stringify(item);

      if (size + itemText.length > limit) {
        break;
      }

      kept.push(item);
      size += itemText.length;
    }

    const omitted = result.length - kept.length;

    return JSON.stringify({
      items: kept,
      truncated: omitted > 0,
      omittedCount: omitted > 0 ? omitted : undefined
    });
  }

  return serialized.slice(0, limit) + '...[truncated]';
}

function logTiming(line) {
  if (!process.env.JOEBOT_TIMING) {
    return;
  }
  try {
    fs.appendFileSync('joebot-timing.log', new Date().toISOString() + ' ' + line + '\n');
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
    this.toolDefinitions = getToolDefinitions();
  }

  clear() {
    this.messages = [];
  }

  getContextSize() {
    return this.messages.length;
  }

  trimHistory() {
    while (this.messages.length > MAX_HISTORY_MESSAGES) {
      const next = this.messages.findIndex(
        (message, index) => index > 0 && message.role === 'user'
      );

      if (next < 0) {
        break;
      }

      this.messages.splice(0, next);
    }
  }

  abort() {
    this.aborted = true;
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
    this.messages.push({role: 'user', content: input.trim()});
    setLastUserText(input.trim());
    this.trimHistory();

    const toolCalls = [];

    for (let step = 0; step < MAX_STEPS; step++) {
      if (this.aborted) {
        return this.finishStopped(toolCalls);
      }

      const stepStart = Date.now();
      const result = await generate({
        messages: this.messages,
        debug: false,
        systemAddition: AGENT_INSTRUCTIONS,
        tools: this.toolDefinitions,
        toolChoice: 'auto',
        onText: this.onText,
        onReset: this.onReset
      });
      logTiming(`step ${step} model ${Date.now() - stepStart}ms provider ${result.provider} model ${result.model} promptChars ${JSON.stringify(this.messages).length + AGENT_INSTRUCTIONS.length + JSON.stringify(this.toolDefinitions).length} toolCalls ${(result.toolCalls || []).length}`);

      if (!result.toolCalls || result.toolCalls.length === 0) {
        this.messages.push({role: 'assistant', content: result.reply});
        this.trimHistory();

        return {...result, toolCalls};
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
        } catch {
          args = {};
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

        if (tool.requiresApproval) {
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
          toolResult = await executeTool(name, args);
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
          content: truncateToolResult(toolResult, name === 'read_file' ? 12000 : MAX_TOOL_RESULT_CHARS)
        });
      }

      this.trimHistory();
    }

    throw new Error(
      `JOEBOT stopped after ${MAX_STEPS} agent steps to prevent an infinite tool loop.`
    );
  }
}

export default Agent;
