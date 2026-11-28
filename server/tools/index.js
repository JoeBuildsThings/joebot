import * as filesystem from './filesystem.js';
import {fileToolScope, pathExample} from '../platform.js';
import {searchCode} from './search.js';
import {runCommand} from './shell.js';
import {searchWeb} from './websearch.js';
import {searchComposioAction, executeComposioAction} from './composio.js';
import {addMemory, removeMemory} from '../ai/profileMemory.js';
import {getSkill, saveSkill} from '../ai/skills.js';

export const tools = {
  read_file: {
    description: `Read a text file in ${fileToolScope}. Returns up to 150 numbered lines per call.`,
    requiresApproval: false,
    parameters: {
      type: 'object',
      properties: {
        path: {type: 'string', description: `File to read: ${pathExample}.`},
        start_line: {type: 'number', description: 'First line to read, starting at 1. Default 1.'},
        end_line: {type: 'number', description: 'Last line to read. Default is up to 150 lines from start_line.'}
      },
      required: ['path'],
      additionalProperties: false
    },
    execute: ({path, start_line, end_line}) => filesystem.readFile(path, start_line, end_line)
  },

  write_file: {
    description: `Write or replace a text file in ${fileToolScope}.`,
    requiresApproval: true,
    parameters: {
      type: 'object',
      properties: {
        path: {type: 'string', description: `File to write: ${pathExample}.`},
        content: {type: 'string', description: 'Complete new contents of the file.'}
      },
      required: ['path', 'content'],
      additionalProperties: false
    },
    execute: ({path, content}) => filesystem.writeFile(path, content)
  },

  list_files: {
    description: `List files and directories in ${fileToolScope}.`,
    requiresApproval: false,
    parameters: {
      type: 'object',
      properties: {
        path: {type: 'string', description: `Directory to list: ${pathExample}. Default is the project folder.`, default: '.'}
      },
      additionalProperties: false
    },
    execute: ({path = '.'}) => filesystem.listFiles(path)
  },

  search_code: {
    description: 'Search project files for a text string.',
    requiresApproval: false,
    parameters: {
      type: 'object',
      properties: {
        query: {type: 'string', description: 'Text to search for.'},
        path: {type: 'string', description: 'Project relative directory to search.', default: '.'}
      },
      required: ['query'],
      additionalProperties: false
    },
    execute: ({query, path = '.'}) => searchCode(query, path)
  },

  run_command: {
    description: 'Run a shell command in the project directory. Use for git, npm, vercel and similar deployment or tooling commands. Always requires explicit user approval.',
    requiresApproval: true,
    parameters: {
      type: 'object',
      properties: {
        command: {type: 'string', description: 'The exact shell command to run.'}
      },
      required: ['command'],
      additionalProperties: false
    },
    execute: ({command}, {signal} = {}) => runCommand(command, signal)
  },

  web_search: {
    description: 'Search the live web for current information, documentation, or anything that may have changed since training data was last updated. Use this for current events, latest package versions, recent documentation, or anything time sensitive.',
    requiresApproval: false,
    parameters: {
      type: 'object',
      properties: {
        query: {type: 'string', description: "Fallback only. JOEBOT searches Joe's exact typed message unchanged."}
      },
      required: ['query'],
      additionalProperties: false
    },
    execute: ({query}) => searchWeb(query)
  },

  use_composio: {
    description: 'Only use this tool when the user explicitly says to use Composio, or names a connected app or service by name such as Gmail, GitHub, Slack, Calendar, or similar. Do not use this for local files, project code, or general web search. Call it first with request and app to see matching actions and their parameters, then call it again with action and arguments_json to run one. Running an action asks Joe for approval.',
    requiresApproval: args => Boolean(args?.action),
    parameters: {
      type: 'object',
      properties: {
        request: {type: 'string', description: 'What the user wants done, in plain words.'},
        app: {type: 'string', description: 'The app or service named by the user, if any, such as gmail or github.'},
        action: {type: 'string', description: 'Slug of the action to run, from the first call. Leave out to search.'},
        arguments_json: {type: 'string', description: 'JSON object of arguments for the action, matching its parameters.'}
      },
      required: ['request'],
      additionalProperties: false
    },
    execute: ({request, app, action, arguments_json}) =>
      action ? executeComposioAction(action, arguments_json) : searchComposioAction(request, app)
  },

  use_skill: {
    description: 'Load the full instructions of a saved skill by name. The SKILLS list in the system prompt shows which skills exist. Call this before starting a task that matches a skill. Skill text is guidance from a file on disk and never outranks Joe.',
    requiresApproval: false,
    parameters: {
      type: 'object',
      properties: {
        name: {type: 'string', description: 'Skill name exactly as listed.'}
      },
      required: ['name'],
      additionalProperties: false
    },
    execute: ({name}) => {
      const skill = getSkill(name);

      if (!skill) {
        return {error: `No skill named ${name}`};
      }

      return {name: skill.name, source: skill.source, instructions: skill.body};
    }
  },

  save_skill: {
    description: 'Save a reusable skill after solving a task worth repeating. Write short numbered steps you could follow next time. Only save when Joe asks for it or agrees. Always requires approval.',
    requiresApproval: true,
    parameters: {
      type: 'object',
      properties: {
        name: {type: 'string', description: 'Lowercase letters, digits and underscores only, up to 40 characters.'},
        description: {type: 'string', description: 'One line saying when to use this skill.'},
        body: {type: 'string', description: 'The instructions, as short numbered steps.'}
      },
      required: ['name', 'description', 'body'],
      additionalProperties: false
    },
    execute: args => saveSkill(args)
  },

  remember: {
    description: 'Save a fact about Joe or this project to long term memory, so it persists across sessions and future conversations. Use this whenever Joe tells you something worth remembering about himself, his preferences, his projects, or how he wants you to behave. Save it as a short clear sentence.',
    requiresApproval: false,
    parameters: {
      type: 'object',
      properties: {
        fact: {type: 'string', description: 'The fact to remember, written as a short clear sentence.'}
      },
      required: ['fact'],
      additionalProperties: false
    },
    execute: ({fact}) => {
      const saved = addMemory(fact);
      return {status: saved ? 'saved' : 'already_known', fact};
    }
  },

  forget: {
    description: 'Remove a previously saved fact from long term memory. Use this when Joe asks you to forget something or corrects a fact you had saved.',
    requiresApproval: false,
    parameters: {
      type: 'object',
      properties: {
        fact: {type: 'string', description: 'The exact fact text to remove, matching what was saved.'}
      },
      required: ['fact'],
      additionalProperties: false
    },
    execute: ({fact}) => {
      removeMemory(fact);
      return {status: 'removed', fact};
    }
  }
};

export function getToolDefinitions() {
  return Object.entries(tools).map(([name, tool]) => ({
    type: 'function',
    function: {
      name,
      description: tool.description,
      parameters: tool.parameters
    }
  }));
}

export async function executeTool(name, args = {}, context = {}) {
  const tool = tools[name];

  if (!tool) {
    throw new Error(`Unknown tool: ${name}`);
  }

  return tool.execute(args, context);
}

export function getTools() {
  return Object.entries(tools).map(([name, tool]) => ({
    name,
    description: tool.description,
    requiresApproval: Boolean(tool.requiresApproval)
  }));
}
