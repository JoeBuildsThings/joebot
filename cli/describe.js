// What JOEBOT says about its own work, in plain words: which tool ran, on
// what, how it went, and what an approval would allow. It draws nothing, so
// the terminal and the web page both use it.
import {g} from './tui/glyphs.js';
import {projectRootProblem} from '../server/platform.js';

const PREVIEW_LINES = 15;

export function clip(value, max) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? text.slice(0, Math.max(1, max - g.ellipsis.length)) + g.ellipsis : text;
}

// 1 entry, 2 entries: summaries read as plain English.
export function count(n, one, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

export function argsOf(request) {
  return request?.arguments || request?.args || request?.input || {};
}

// What a tool call is doing, as a verb and the thing it acts on.
export function toolParts(tool, args) {
  const a = args || {};
  switch (tool) {
    case 'read_file':
      return ['Read', a.path];
    case 'list_files':
      return ['List', a.path && a.path !== '.' ? a.path : 'this folder'];
    case 'search_code':
      return ['Search', a.query];
    case 'find_files':
      return ['Find', a.pattern];
    case 'web_search':
      return ['Web', a.query];
    case 'write_file':
      return ['Write', a.path];
    case 'edit_file':
      return ['Edit', a.path];
    case 'run_command':
      return ['Run', a.command];
    case 'use_skill':
      return ['Skill', a.name];
    case 'save_skill':
      return ['Save skill', a.name];
    case 'remember':
      return ['Remember', a.fact];
    case 'forget':
      return ['Forget', a.fact];
    case 'read_page':
      return ['Open', String(a.url || '').replace(/^https?:\/\//, '')];
    case 'check_command':
      return [a.stop === true ? 'Stop' : 'Check', `command ${a.id ?? ''}`.trim()];
    case 'explore':
      return ['Explore', a.task];
    case 'ask_user':
      return ['Ask', a.question];
    case 'update_tasks':
      return ['Tasks', ''];
    default: {
      const [, server, name] = String(tool).match(/^mcp__(.+?)__(.+)$/) || [];
      const main = Object.values(a).find(value => typeof value === 'string' && value.trim());
      return server ? [server, [name, main].filter(Boolean).join(' ')] : [String(tool || 'Tool'), ''];
    }
  }
}

// The thing a step acts on. Sometimes only its result says: a search can use
// the user's words instead of the model's, and a command is known by its id.
export function targetOf(event) {
  const {query, command} = (event.tool === 'web_search' || event.tool === 'check_command') && event.result ? event.result : {};
  return event.target ?? query ?? command ?? toolParts(event.tool, event.arguments)[1];
}

export function toolLabel(tool, args, max = 50) {
  const [verb, target] = toolParts(tool, args);
  return clip([verb, target].filter(Boolean).join(' '), max);
}

function firstList(result) {
  if (Array.isArray(result)) {
    return result;
  }
  if (result && typeof result === 'object') {
    for (const value of Object.values(result)) {
      if (Array.isArray(value)) {
        return value;
      }
    }
  }
  return null;
}

function textOf(result) {
  if (typeof result === 'string') {
    return result;
  }
  if (result && typeof result === 'object') {
    for (const key of ['content', 'text', 'stdout', 'output']) {
      if (typeof result[key] === 'string') {
        return result[key];
      }
    }
  }
  return '';
}

// read_file puts a range note above the lines, so count numbered lines only.
function readSize(text) {
  const numbered = (text.match(/^\d+: /gm) || []).length;
  return count(numbered || text.split('\n').length, 'line');
}

export function changeCounts(added, removed) {
  return [added && `${added} added`, removed && `${removed} removed`].filter(Boolean).join(', ') || 'Written';
}

function summarize(event) {
  const result = event.result;
  if (result == null) {
    return 'Done';
  }
  const list = firstList(result);
  const text = textOf(result);
  switch (event.tool) {
    case 'read_file':
      return text ? readSize(text) : 'Read';
    case 'list_files':
      return list ? count(list.length, 'entry', 'entries') : 'Listed';
    case 'search_code':
      return list ? count(result.total ?? list.length, 'match', 'matches') : 'Searched';
    case 'find_files':
      return list ? count(result.total ?? list.length, 'file') : 'Searched';
    case 'web_search':
      return list ? count(list.length, 'result') : 'Searched';
    case 'write_file':
    case 'edit_file':
      if (result.linesAdded === undefined) {
        return 'Written';
      }
      return !result.bytesWritten && result.status ? 'No change needed' : changeCounts(result.linesAdded, result.linesRemoved);
    case 'read_page': {
      if (result.moved_to) {
        return `Moved to ${new URL(result.moved_to).host}`;
      }
      const part = /^1 of 1$/.test(result.part) ? '' : `part ${result.part}`;
      return [clip(result.title, 48), part].filter(Boolean).join(', ').replace(/^./, c => c.toUpperCase()) || 'Read';
    }
    case 'explore':
      return `Reported back after ${count(result.lookups, 'lookup')}`;
    case 'ask_user':
      return result.answer ? clip(visible(result.answer), 70) : 'Closed without an answer';
    case 'update_tasks':
      return `${result.done} of ${result.done + result.left} done`;
    case 'check_command':
    case 'run_command': {
      if (result.running) {
        return event.tool === 'run_command' ? 'Running in the background' : 'Still running';
      }
      if (event.arguments?.stop === true) {
        return 'Stopped';
      }
      const code = result.exitCode ?? result.code ?? result.status;
      // A failure's reason is usually on stderr; prefer the line naming it.
      const errors = code ? String(result.stderr || '').split('\n').map(l => l.trim()).filter(Boolean) : [];
      const line = errors.find(l => /error/i.test(l)) || errors[0] || text.trim().split('\n')[0] || '';
      const outcome = code != null ? `exit ${code}` : result.success === false ? 'stopped early' : 'Done';
      return [outcome, clip(line, 50)]
        .filter(Boolean)
        .join(', ');
    }
    case 'use_skill':
      return 'Skill loaded';
    case 'save_skill':
      return 'Skill saved';
    case 'remember':
      return result.status === 'already_known' ? 'Already known' : result.scope === 'project' ? 'Saved for this project' : 'Saved for every project';
    case 'forget':
      return 'Forgotten';
    default:
      return text ? clip(text, 70) : clip(JSON.stringify(result), 70);
  }
}

export function detailOfEvent(event) {
  if (event.detail) {
    return event.detail;
  }
  const result = event.result;
  const errorText = result && typeof result === 'object' && result.error ? String(result.error) : '';
  if (event.phase === 'denied') {
    return 'Denied';
  }
  if (errorText) {
    return `Error: ${clip(errorText, 70)}`;
  }
  if (event.phase === 'requested') {
    return 'Running';
  }
  return summarize(event);
}

// How a step stands: running, failed or done. A saved step says so itself, or
// in a chat from before 1.4.0 only through its words.
export function stateOf(event) {
  if (event.state) {
    return event.state;
  }
  if (event.phase === 'requested') {
    return 'running';
  }
  const {result, arguments: args} = event;
  const failed =
    result && typeof result === 'object'
      ? Boolean(result.error) || (result.success === false && args?.stop !== true)
      : /^(Denied$|Error: |stopped early|exit (?!0\b))/.test(detailOfEvent(event));
  return event.phase === 'denied' || failed ? 'failed' : 'done';
}

// Control and text direction characters could make a command look like
// something else on the card, so they are shown as a plain question mark.
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g;

export function visible(text) {
  return String(text ?? '').replace(/\r\n/g, '\n').replace(/\t/g, '  ').replace(HIDDEN, '?');
}

// What the user is approving. Shell commands are always shown in full up to
// PREVIEW_LINES, with a count of anything beyond, so nothing is hidden.
export function approvalLines(tool, args, showAll) {
  let lines;
  if (tool === 'run_command') {
    lines = visible(args.command).split('\n');
  } else if (tool === 'write_file') {
    // One final newline ends the last line, it does not start another.
    lines = visible(args.content).replace(/\n$/, '').split('\n');
  } else if (tool === 'remember') {
    // Saved as one line, so shown as one.
    lines = [visible(String(args.fact ?? '').replace(/\s+/g, ' ').trim())];
  } else if (tool === 'read_page') {
    lines = [visible(args.url)];
  } else if (tool === 'start_mcp_server') {
    lines = args.lines.map(visible);
  } else {
    lines = visible(JSON.stringify(args, null, 1)).split('\n');
  }
  const limit = showAll ? lines.length : tool === 'write_file' ? 7 : PREVIEW_LINES;
  const shown = lines.slice(0, limit);
  return {shown, more: lines.length - shown.length};
}

// What the lines of a change cannot show, or an empty text.
export function changeWarning(change) {
  if (change?.binary) {
    return 'This replaces a file that is not text.';
  }
  return change && !change.rows.length ? 'Only blank endings or line endings change.' : '';
}

export function approvalTitle(tool, args, change) {
  if (change) {
    return [
      change.created ? 'Create this file?' : tool === 'edit_file' ? 'Make this change?' : 'Replace this file?',
      `${visible(args.path)}, ${changeCounts(change.added, change.removed).replace('Written', 'no lines changed')}`
    ];
  }
  switch (tool) {
    case 'run_command':
      return [args.background === true ? 'Run this command in the background?' : 'Run this command?', ''];
    case 'read_page':
      return ['Open this web page?', ''];
    case 'write_file':
      return ['Write this file?', `${visible(args.path)}, ${count(String(args.content || '').replace(/\n$/, '').split('\n').length, 'line')}`];
    case 'save_skill':
      return ['Save this skill?', visible(args.name)];
    case 'remember':
      return ['Remember this?', args.scope === 'everywhere' || projectRootProblem ? 'In every project' : 'Only in this project'];
    case 'start_mcp_server':
      return ['Start this MCP server?', `${visible(args.name)}, listed in ${visible(args.file)}. It runs with your permissions.`];
    default: {
      const [, server, name] = String(tool).match(/^mcp__(.+?)__(.+)$/) || [];
      return [server ? `Let ${server} run ${name}?` : `Allow ${toolLabel(tool, args, 40)}?`, ''];
    }
  }
}
