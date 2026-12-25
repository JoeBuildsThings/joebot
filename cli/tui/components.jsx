import React, {createContext, useContext, useEffect, useState} from 'react';
import {Box, Text} from 'ink';
import os from 'os';
import fs from 'fs';
import {g, wordmark} from './glyphs.js';
import {editorRows} from './editor.js';
import models from '../../server/config/models.js';
import {projectRootProblem} from '../../server/platform.js';

const VERSION = (() => {
  try {
    return JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;
  } catch {
    return '';
  }
})();

export const ACCENT = '#4D9DFF';
export const CYAN = '#2EE6E6';
export const NAME = 'JOEBOT';
const CODE_COLOR = '#A9C9FF';
const WARN = 'yellow';

// Below this width the layout goes compact: the small wordmark, tool results
// under their label when they do not fit, and shorter hints. Phones in
// portrait sit at 40 to 60.
export const COMPACT_BELOW = 60;

// Text wider than this is hard to read, so very wide terminals keep a column.
const MAX_WIDTH = 100;

export function layoutFor(columns, rows) {
  const cols = Math.max(20, columns || 80);
  // One spare column: filling the last column makes some terminals wrap early.
  return {cols, rows: rows || 24, compact: cols < COMPACT_BELOW, width: Math.min(cols - 1, MAX_WIDTH)};
}

export const LayoutContext = createContext(layoutFor(process.stdout.columns, process.stdout.rows));

export function useLayout() {
  return useContext(LayoutContext);
}

export const COMMANDS = [
  ['/help', 'Show commands and keys'],
  ['/model', 'List or reorder models'],
  ['/plan', 'Plan first, change nothing: /plan add dark mode'],
  ['/go', 'Carry out the plan'],
  ['/undo', 'Put back the files changed last'],
  ['/review', 'Look for bugs in uncommitted changes'],
  ['/usage', 'Show free requests left today'],
  ['/status', 'Show model and context size'],
  ['/chats', 'List recent chats'],
  ['/resume', 'Reopen a chat: /resume 1'],
  ['/new', 'Start a new chat'],
  ['/tools', 'List tools and approvals'],
  ['/permissions', 'List session approvals'],
  ['/revoke', 'Clear session approvals'],
  ['/memory', 'What it remembers: /memory forget 1'],
  ['/skills', 'List installed skills'],
  ['/doctor', 'Check setup and keys'],
  ['/clear', 'Clear screen, start fresh'],
  ['/exit', 'Quit JOEBOT']
];

// Every key is on a normal keyboard and on the Termux extra keys row
// (ESC, CTRL, TAB, arrows, HOME, END). Nothing needs a function key.
export const KEYS = [
  ['Enter', 'Send'],
  ['\\ then Enter', 'Start a new line. Alt+Enter does too'],
  ['Esc', 'Stop the reply, or clear the line'],
  ['Ctrl+C', 'Cancel; press twice to quit'],
  ['Up, Down', 'Move between lines, browse history or the / menu'],
  ['Tab', 'Complete a / command'],
  ['Home, End', 'Jump to line start or end'],
  ['Ctrl+A, E', 'Jump to line start or end'],
  ['Ctrl+U', 'Clear the line'],
  ['y, a, n', 'Approve once, for the session, or deny'],
  ['d', 'Show the full command or file']
];

export const APPROVAL_LABELS = {
  once: 'Yes, this time',
  session: 'Yes, for the rest of this session',
  deny: 'No'
};

const SHORT_LABELS = {once: 'Yes', session: 'Session', deny: 'No'};

export function clip(value, max) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? text.slice(0, Math.max(1, max - g.ellipsis.length)) + g.ellipsis : text;
}

export function shortPath(target) {
  const home = os.homedir();
  return target === home ? '~' : target.startsWith(home + '/') ? '~' + target.slice(home.length) : target;
}

// 1 entry, 2 entries: summaries read as plain English.
export function count(n, one, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

export function formatTokens(count) {
  return count >= 1000 ? `${(count / 1000).toFixed(1)}k` : String(count);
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
    default:
      return [String(tool || 'Tool'), ''];
  }
}

export function toolLabel(tool, args, max = 50) {
  const [verb, target] = toolParts(tool, args);
  return clip([verb, target].filter(Boolean).join(' '), max);
}

// Blend from ACCENT to CYAN, t from 0 to 1.
function blend(t) {
  const at = (hex, i) => parseInt(hex.slice(1 + i * 2, 3 + i * 2), 16);
  return '#' + [0, 1, 2].map(i => Math.round(at(ACCENT, i) + (at(CYAN, i) - at(ACCENT, i)) * t).toString(16).padStart(2, '0')).join('');
}

const STEP = 3;

function Wordmark({lines}) {
  const total = lines[0].length;
  return (
    <Box flexDirection="column">
      {lines.map((line, y) => (
        <Text key={y}>
          {(line.match(new RegExp(`.{1,${STEP}}`, 'g')) || []).map((part, i) => (
            <Text key={i} color={blend((i * STEP) / total)}>
              {part}
            </Text>
          ))}
        </Text>
      ))}
    </Box>
  );
}

// Model ids can be long. Drop the least useful parts first, so the name
// itself is only cut when nothing else is left to drop.
export function fitModel(id, room) {
  const full = String(id || '');
  const free = full.replace(/:free$/, '');
  const options = [full, free, free.split('/').pop()];
  return options.find(option => option.length <= room) || clip(options[2], room);
}

function Fact({label, children}) {
  return (
    <Text>
      <Text dimColor>{label.padEnd(8)}</Text>
      {children}
    </Text>
  );
}

export function Welcome() {
  const {width, rows} = useLayout();
  // At 40 columns the wordmark needs every column, so the margin goes.
  const pad = width < 40 ? 0 : 1;
  const mark = wordmark(width - pad, rows);
  const first = models.all[0] || {model: 'none set'};
  const room = Math.max(10, width - 8 - pad);
  const via = ` via ${models.name || 'OpenRouter'}`;
  const model = fitModel(first.model, room);
  return (
    <Box flexDirection="column" marginTop={1} marginBottom={1} paddingLeft={pad}>
      {mark.length ? (
        <Wordmark lines={mark} />
      ) : (
        <Text bold color={CYAN}>
          {NAME}
        </Text>
      )}
      <Text> </Text>
      <Fact label="model">
        <Text>{model}</Text>
        {model.length + via.length <= room ? <Text dimColor>{via}</Text> : null}
      </Fact>
      <Fact label="folder">
        <Text>{clip(shortPath(process.cwd()), room)}</Text>
      </Fact>
      {VERSION ? (
        <Fact label="version">
          <Text>{VERSION}</Text>
        </Fact>
      ) : null}
      <Text> </Text>
      <Text>
        At your service. <Text dimColor>{width < 44 ? '' : 'Type '}</Text>
        <Text color={CYAN}>/</Text>
        <Text dimColor> for commands.</Text>
      </Text>
    </Box>
  );
}

// Word wrap with a hanging indent, so a long message stays lined up under
// its first word instead of running back to column 0 on narrow screens.
export function bandLines(text, width, max = Infinity) {
  const lead = ` ${g.prompt} `;
  const room = Math.max(8, width - lead.length - 1);
  const finish = rows => rows.map((line, i) => ((i ? ' '.repeat(lead.length) : lead) + line).padEnd(width));
  // Several lines are most likely code, so they keep their shape.
  if (String(text).trim().includes('\n')) {
    const all = wrapRows(String(text).trimEnd(), room);
    const hidden = all.length - max + 1;
    return finish(all.length > max ? [...all.slice(0, max - 1), clip(count(hidden, 'more line'), room)] : all);
  }
  const rows = [];
  let row = '';
  for (let word of String(text).replace(/\s+/g, ' ').trim().split(' ')) {
    while (word.length > room) {
      if (row) {
        rows.push(row);
        row = '';
      }
      rows.push(word.slice(0, room));
      word = word.slice(room);
    }
    if (!row) {
      row = word;
    } else if (row.length + 1 + word.length <= room) {
      row += ' ' + word;
    } else {
      rows.push(row);
      row = word;
    }
  }
  rows.push(row);
  return finish(rows);
}

// What you typed: a solid bar down the left and bold text, with no painted
// background, so it reads the same on dark and light terminals.
export function Band({text, max}) {
  const {width} = useLayout();
  return (
    <Box flexDirection="column">
      {bandLines(text, width, max).map((line, i) => (
        <Text key={i} bold>
          <Text color={ACCENT}>{g.turn}</Text>
          {` ${line.slice(3).trimEnd()}`}
        </Text>
      ))}
    </Box>
  );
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

function changeCounts(added, removed) {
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
    case 'run_command': {
      const code = result.exitCode ?? result.code ?? result.status;
      // A failure's reason is usually on stderr; prefer the line naming it.
      const errors = code ? String(result.stderr || '').split('\n').map(l => l.trim()).filter(Boolean) : [];
      const line = errors.find(l => /error/i.test(l)) || errors[0] || text.trim().split('\n')[0] || '';
      const outcome = code != null ? `exit ${code}` : result.success === false ? 'stopped early' : 'Done';
      return [outcome, clip(line, 50)]
        .filter(Boolean)
        .join(` ${g.sep} `);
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

const VERB = 7;
const TOOL_WIDTH = 72;

// Tool activity sits quietly between your message and the answer: a mark, a
// verb, the target, and the outcome on the right. When the outcome does not
// fit beside the target it goes on its own line underneath.
export function toolRow(event, width) {
  const [verb, asked] = toolParts(event.tool, event.arguments);
  // A web search may use the user's words instead of the model's.
  const target = event.tool === 'web_search' ? event.result?.query || asked : asked;
  const detail = detailOfEvent(event);
  const failed = detail === 'Denied' || /^(Error|stopped early|exit (?!0\b))/.test(detail);
  const running = event.phase === 'requested' && detail === 'Running';
  const room = Math.min(width, TOOL_WIDTH) - 4;
  const name = verb.padEnd(VERB);
  const what = clip(target, Math.max(6, width - 4 - name.length - 1));
  const left = what ? `${name} ${what}` : name;
  const inline = left.length + 2 + detail.length <= room;
  return {
    mark: failed ? g.fail : running ? g.run : g.ok,
    failed,
    running,
    name,
    what,
    detail: inline ? detail : clip(detail, Math.max(8, width - 6)),
    gap: inline ? room - left.length - detail.length : 0,
    inline
  };
}

function ToolLine({event}) {
  const {width} = useLayout();
  if (event.phase === 'note') {
    return (
      <Box paddingLeft={2}>
        <Text dimColor>{g.note} </Text>
        <Prose text={event.text} width={width - 4} />
      </Box>
    );
  }
  const row = toolRow(event, width);
  const tone = row.failed ? 'red' : row.running ? CYAN : ACCENT;
  return (
    <Box flexDirection="column">
      <Text>
        <Text color={tone}>{`  ${row.mark} `}</Text>
        <Text color={row.failed ? 'red' : undefined}>{row.name}</Text>
        {row.what ? <Text dimColor>{` ${row.what}`}</Text> : null}
        {row.inline ? (
          <Text color={row.failed ? 'red' : undefined} dimColor={!row.failed}>
            {' '.repeat(row.gap) + row.detail}
          </Text>
        ) : null}
      </Text>
      {row.inline ? null : (
        <Text color={row.failed ? 'red' : undefined} dimColor={!row.failed}>{`      ${row.detail}`}</Text>
      )}
    </Box>
  );
}

// Inline markdown: `code` and **bold**. Everything else is plain text.
function Inline({text}) {
  const parts = String(text).split(/(`[^`]+`|\*\*[^*]+\*\*)/);
  return (
    <Text>
      {parts.map((part, i) => {
        if (part.startsWith('`') && part.endsWith('`') && part.length > 1) {
          return (
            <Text key={i} color={CYAN}>
              {part.slice(1, -1)}
            </Text>
          );
        }
        if (part.startsWith('**') && part.endsWith('**') && part.length > 3) {
          return (
            <Text key={i} bold>
              {part.slice(2, -2)}
            </Text>
          );
        }
        return part;
      })}
    </Text>
  );
}

// Ink's wrapper keeps the space at each break, so wrapped lines started one
// column off. Prose is wrapped here instead, word by word, keeping inline
// code and bold spans whole and measuring them without their markers.
const TOKEN = /`[^`]*`\S*|\*\*[^*]+\*\*\S*|\S+/g;

function visibleLength(token) {
  return token.replace(/`/g, '').replace(/\*\*/g, '').length;
}

export function wrapInline(text, width) {
  const rows = [];
  let row = '';
  let length = 0;
  for (let token of String(text).match(TOKEN) || []) {
    let size = visibleLength(token);
    // A token wider than a whole line (long filenames, URLs) fills the
    // current line and continues on the next, instead of leaving a lone
    // list number like "1." stranded above it.
    while (size > width) {
      const room = length ? width - length - 1 : width;
      if (room < 4) {
        rows.push(row);
        row = '';
        length = 0;
        continue;
      }
      rows.push(row ? `${row} ${token.slice(0, room)}` : token.slice(0, room));
      token = token.slice(room);
      size = visibleLength(token);
      row = '';
      length = 0;
    }
    if (length && length + 1 + size > width) {
      rows.push(row);
      row = token;
      length = size;
    } else {
      row = row ? `${row} ${token}` : token;
      length = length ? length + 1 + size : size;
    }
  }
  rows.push(row);
  return rows;
}

function Prose({text, width, lead = ''}) {
  const rows = wrapInline(text, Math.max(8, width - lead.length));
  const pad = ' '.repeat(lead.length);
  return (
    <Box flexDirection="column">
      {rows.map((row, i) => (
        <Text key={i}>
          {i === 0 ? lead : pad}
          <Inline text={row || ' '} />
        </Text>
      ))}
    </Box>
  );
}

const FENCE = '\x60\x60\x60';

function parseBlocks(text) {
  const blocks = [];
  let code = null;
  for (const line of String(text || '').split('\n')) {
    const fenced = line.trim().startsWith(FENCE);
    if (fenced && !code) {
      code = {lang: line.trim().slice(3).trim(), rows: []};
    } else if (fenced && code) {
      blocks.push(code);
      code = null;
    } else if (code) {
      code.rows.push(line);
    } else {
      blocks.push({line});
    }
  }
  if (code) {
    blocks.push(code);
  }
  return blocks;
}

// Code is wrapped here rather than by Ink so wrapped parts keep the gutter
// and are indented, which tells them apart from real new lines.
function codeRows(rows, avail) {
  const out = [];
  for (const row of rows) {
    const parts = wrapRows(row, avail);
    parts.forEach((part, index) => out.push(index === 0 ? part : `  ${part}`));
  }
  return out;
}

// A light gutter instead of a box: it survives copy and paste better, and
// costs no width on a phone.
function CodeBlock({block, width}) {
  return (
    <Box flexDirection="column">
      {block.lang ? <Text dimColor>{`${g.bar} ${block.lang}`}</Text> : null}
      {codeRows(block.rows, Math.max(8, width - 4)).map((row, i) => (
        <Text key={i}>
          <Text dimColor>{`${g.bar} `}</Text>
          <Text color={CODE_COLOR}>{row || ' '}</Text>
        </Text>
      ))}
    </Box>
  );
}

// Explicit widths everywhere: Ink wraps text in a flexGrow box at the wrong
// width, which left single words stranded on narrow screens.
function Reply({text}) {
  const {width} = useLayout();
  const inner = width - 2;
  return (
    <Box flexDirection="column" width={inner}>
      {parseBlocks(text).map((block, i) => {
        if (block.rows) {
          return <CodeBlock key={i} block={block} width={inner} />;
        }
        const line = block.line;
        // Table separator rows are only dashes and pipes; the rows read fine without them.
        if (/^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*(:?-{3,}:?)?\s*$/.test(line)) {
          return null;
        }
        if (/^#{1,6}\s/.test(line)) {
          return (
            <Text key={i} bold color={ACCENT}>
              {line.replace(/^#+\s*/, '')}
            </Text>
          );
        }
        const bullet = line.match(/^(\s*)[-*+]\s+(.*)$/);
        if (bullet) {
          return <Prose key={i} text={bullet[2]} width={inner} lead={`${bullet[1]}${g.bullet} `} />;
        }
        return line.trim() ? <Prose key={i} text={line} width={inner} lead={line.match(/^\s*/)[0]} /> : <Text key={i}> </Text>;
      })}
    </Box>
  );
}

export function Message({item}) {
  const events = item.events || [];
  return (
    <Box flexDirection="column" marginBottom={1}>
      <Band text={item.input} max={14} />
      {events.map((event, i) => (
        <ToolLine key={i} event={event} />
      ))}
      {item.reply ? (
        <Box marginTop={events.length ? 1 : 0}>
          <Text color={CYAN}>{g.reply} </Text>
          <Reply text={item.reply} />
        </Box>
      ) : null}
    </Box>
  );
}

function Working({label}) {
  const {compact} = useLayout();
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick(t => t + 1), 150);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.floor((tick * 150) / 1000);
  return (
    <Text>
      <Text color={CYAN}>{g.frames[tick % g.frames.length]} </Text>
      <Text color={ACCENT}>{label}</Text>
      <Text dimColor>{compact ? ` ${seconds}s` : ` (${seconds}s ${g.sep} esc to stop)`}</Text>
    </Text>
  );
}

function wrapRows(text, width) {
  const rows = [];
  for (const raw of String(text).split('\n')) {
    let line = raw.replace(/\t/g, '  ');
    if (!line) {
      rows.push('');
      continue;
    }
    while (line.length > width) {
      let cut = line.lastIndexOf(' ', width);
      if (cut < Math.floor(width / 2)) {
        cut = width;
      }
      rows.push(line.slice(0, cut).replace(/\s+$/, ''));
      line = line.slice(cut).replace(/^\s+/, '');
    }
    rows.push(line);
  }
  return rows;
}

export function Live({item, paused, text}) {
  const {width, rows: screen} = useLayout();
  const avail = Math.max(4, screen - 9);
  const events = item.events || [];
  const showTools = paused || avail < 9 ? 0 : Math.min(events.length, avail >= 20 ? 4 : 2);
  const budget = paused ? 0 : Math.max(0, Math.min(14, avail - 2 - showTools * 2));
  const w = Math.max(10, width - 3);
  let inFence = false;
  const rows = [];
  if (text) {
    for (const row of wrapRows(text, w)) {
      if (row.trim().startsWith(FENCE)) {
        inFence = !inFence;
      } else {
        rows.push({row, code: inFence});
      }
    }
  }
  const tail = budget >= 2 ? rows.slice(Math.max(0, rows.length - budget)) : [];
  const shown = events.slice(Math.max(0, events.length - showTools));
  return (
    <Box flexDirection="column" marginBottom={1}>
      <Band text={item.input} max={3} />
      {shown.map((event, i) => (
        <ToolLine key={i} event={event} />
      ))}
      {tail.map((r, i) => (
        <Text key={i} color={r.code ? CODE_COLOR : undefined}>
          {'  ' + r.row}
        </Text>
      ))}
      {paused ? null : <Working label={events.length ? 'Working' : 'Thinking'} />}
    </Box>
  );
}

const PREVIEW_LINES = 15;

// Control and text direction characters could make a command look like
// something else on the card, so they are shown as a plain question mark.
const HIDDEN = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g;

export function visible(text) {
  return String(text ?? '').replace(/\r\n/g, '\n').replace(/\t/g, '  ').replace(HIDDEN, '?');
}

// What the user is approving. Shell commands are always shown in full up to
// PREVIEW_LINES, with a count of anything beyond, so nothing is hidden.
function approvalLines(tool, args, showAll) {
  let lines;
  if (tool === 'run_command') {
    lines = visible(args.command).split('\n');
  } else if (tool === 'write_file') {
    // One final newline ends the last line, it does not start another.
    lines = visible(args.content).replace(/\n$/, '').split('\n');
  } else if (tool === 'remember') {
    // Saved as one line, so shown as one.
    lines = [visible(String(args.fact ?? '').replace(/\s+/g, ' ').trim())];
  } else {
    lines = visible(JSON.stringify(args, null, 1)).split('\n');
  }
  const limit = showAll ? lines.length : tool === 'write_file' ? 7 : PREVIEW_LINES;
  const shown = lines.slice(0, limit);
  return {shown, more: lines.length - shown.length};
}

const DIFF_COLORS = {add: 'green', del: 'red'};
const DIFF_MARKS = {add: '+', del: '-', same: ' ', gap: ' '};
const DIFF_LINES = 14;

// A file change: removed lines in red, added ones in green, each also marked
// so it reads without colour.
function DiffBody({change, showDetail, room}) {
  const {rows: height, compact} = useLayout();
  const limit = showDetail ? change.rows.length : compact || height < 30 ? 8 : DIFF_LINES;
  const shown = change.rows.slice(0, limit);
  const more = change.rows.slice(limit).filter(row => row.type !== 'gap').length;
  const digits = String(Math.max(0, ...change.rows.map(row => row.line || 0))).length;
  const size = digits + 3;
  return (
    <Box flexDirection="column" marginY={1}>
      {change.binary ? <Text color={WARN}>This replaces a file that is not text.</Text> : null}
      {change.rows.length ? null : <Text dimColor>Only blank endings or line endings change.</Text>}
      {shown.map((row, i) =>
        wrapRows(row.type === 'gap' ? g.ellipsis : visible(row.text), Math.max(8, room - size)).map((part, j) => (
          <Text key={`${i}.${j}`}>
            <Text dimColor>{(j || row.line === null ? '' : String(row.line)).padStart(digits)} </Text>
            <Text color={DIFF_COLORS[row.type]} dimColor={!DIFF_COLORS[row.type]}>
              {`${j ? ' ' : DIFF_MARKS[row.type]} ${part || ' '}`}
            </Text>
          </Text>
        ))
      )}
      {more > 0 ? <Text dimColor>{`${' '.repeat(size)}${count(more, 'more line')}. Press d to see all.`}</Text> : null}
    </Box>
  );
}

// The thing being approved sits behind its own gutter: numbered lines for a
// file, a shell prompt for a command, a plain bar for a memory.
function ApprovalBody({approval, showDetail, room}) {
  const {shown, more} = approvalLines(approval.tool, argsOf(approval), showDetail);
  const command = approval.tool === 'run_command';
  const digits = String(shown.length).length;
  const numbered = approval.tool !== 'remember';
  const lead = i => (command ? (i ? '  ' : '$ ') : `${numbered ? `${String(i + 1).padStart(digits)} ` : ''}${g.bar} `);
  const size = lead(0).length;
  return (
    <Box flexDirection="column" marginY={1}>
      {shown.map((line, i) =>
        wrapRows(line, Math.max(8, room - size)).map((part, j) => (
          <Text key={`${i}.${j}`}>
            <Text dimColor>{j ? (command ? '  ' : `${numbered ? ' '.repeat(digits + 1) : ''}${g.bar} `) : lead(i)}</Text>
            <Text color={command ? CYAN : CODE_COLOR} bold={command}>
              {part || ' '}
            </Text>
          </Text>
        ))
      )}
      {more > 0 ? <Text dimColor>{`${' '.repeat(size)}${count(more, 'more line')}. Press d to see all.`}</Text> : null}
    </Box>
  );
}

function approvalTitle(tool, args, change) {
  if (change) {
    return [
      change.created ? 'Create this file?' : tool === 'edit_file' ? 'Make this change?' : 'Replace this file?',
      `${visible(args.path)} ${g.sep} ${changeCounts(change.added, change.removed).replace('Written', 'no lines changed')}`
    ];
  }
  switch (tool) {
    case 'run_command':
      return ['Run this command?', ''];
    case 'write_file':
      return ['Write this file?', `${visible(args.path)} ${g.sep} ${count(String(args.content || '').replace(/\n$/, '').split('\n').length, 'line')}`];
    case 'save_skill':
      return ['Save this skill?', visible(args.name)];
    case 'remember':
      return ['Remember this?', args.scope === 'everywhere' || projectRootProblem ? 'In every project' : 'Only in this project'];
    default:
      return [`Allow ${toolLabel(tool, args, 40)}?`, ''];
  }
}

export function ApprovalCard({approval, decisions, choice, showDetail}) {
  const {compact, rows, width} = useLayout();
  const args = argsOf(approval);
  const [title, about] = approvalTitle(approval.tool, args, approval.change);
  const short = compact || rows < 22;
  const room = width - 4;

  const options = short ? (
    <Text>
      {decisions.map((decision, i) => (
        <Text key={decision} color={i === choice ? CYAN : undefined} bold={i === choice} dimColor={i !== choice}>
          {`${i === choice ? g.prompt : ' '} ${i + 1} ${SHORT_LABELS[decision]}  `}
        </Text>
      ))}
    </Text>
  ) : (
    <Box flexDirection="column">
      {decisions.map((decision, i) => (
        <Text key={decision} color={i === choice ? CYAN : undefined} bold={i === choice}>
          {`${i === choice ? g.prompt : ' '} ${i + 1}  ${APPROVAL_LABELS[decision]}`}
        </Text>
      ))}
    </Box>
  );

  return (
    <Box flexDirection="column" borderStyle={g.border} borderColor={WARN} paddingX={1} marginBottom={1} width={width}>
      <Text bold color={WARN}>
        {title}
      </Text>
      {about ? wrapRows(about, room).map((row, i) => <Text key={i}>{row}</Text>) : null}
      {approval.change ? (
        <DiffBody change={approval.change} showDetail={showDetail} room={room} />
      ) : (
        <ApprovalBody approval={approval} showDetail={showDetail} room={room} />
      )}
      {options}
    </Box>
  );
}

export function CommandMenu({matches, selected}) {
  const {width} = useLayout();
  if (!matches.length) {
    return null;
  }
  const pad = 14;
  const start = Math.max(0, Math.min(selected - 2, matches.length - 6));
  const view = matches.slice(start, start + 6);
  const hidden = matches.length - view.length;
  return (
    <Box flexDirection="column">
      {view.map(([name, description], i) => {
        const active = start + i === selected;
        return (
          <Text key={name}>
            <Text color={CYAN}>{active ? `${g.prompt} ` : '  '}</Text>
            <Text color={active ? CYAN : undefined} bold={active}>
              {name.padEnd(pad)}
            </Text>
            <Text dimColor={!active}>{clip(description, Math.max(8, width - pad - 2))}</Text>
          </Text>
        );
      })}
      {hidden > 0 ? <Text dimColor>{`  ${hidden} more, use up and down`}</Text> : null}
    </Box>
  );
}

// Shows the lines around the cursor. While Joebot works there is less room,
// because the live area above needs it.
function PromptLine({text, cursor, active, placeholder, tight}) {
  const {width, rows} = useLayout();
  const mark = <Text color={active ? ACCENT : 'gray'} bold>{`${g.prompt} `}</Text>;
  if (text.length === 0) {
    return (
      <Text>
        {mark}
        <Text inverse={active}> </Text>
        <Text dimColor>{placeholder}</Text>
      </Text>
    );
  }
  const {view, above, below} = editorRows({text, cursor}, Math.max(8, width - 3), tight ? 2 : Math.max(3, Math.min(8, Math.floor(rows / 4))));
  const hidden = above + below;
  return (
    <Box flexDirection="column">
      {view.map((row, i) => (
        <Text key={i} wrap="truncate">
          {i ? '  ' : mark}
          {row.before}
          {row.cursor === null ? null : <Text inverse={active}>{row.cursor}</Text>}
          {row.after || (row.before || row.cursor ? '' : ' ')}
        </Text>
      ))}
      {hidden ? <Text dimColor>{`  ${count(hidden, 'more line')}`}</Text> : null}
    </Box>
  );
}

// A rule with a label set into its right end. The label is the model and
// context size, so the footer below is free for hints.
function LabelRule({label, active}) {
  const {width} = useLayout();
  const tail = 2;
  const text = label ? ` ${label} ` : '';
  return (
    <Text>
      <Text color={active ? ACCENT : undefined} dimColor={!active}>
        {g.rule.repeat(Math.max(0, width - text.length - (text ? tail : 0)))}
      </Text>
      <Text dimColor>{text}</Text>
      <Text color={active ? ACCENT : undefined} dimColor={!active}>
        {text ? g.rule.repeat(tail) : ''}
      </Text>
    </Text>
  );
}

// The status is a model id, then a context size after the last separator.
export function fitStatus(status, room) {
  const text = String(status || '');
  if (text.length <= room) {
    return text;
  }
  const match = text.match(/^(\S+)(\s.*)$/);
  const [model, rest] = match ? [match[1], match[2]] : [text, ''];
  return fitModel(model, Math.max(8, room - rest.length)) + rest;
}

export function PromptBox({status, ...props}) {
  const {width} = useLayout();
  return (
    <Box flexDirection="column">
      <LabelRule label={fitStatus(status, width - 8)} active={props.active} />
      <PromptLine {...props} />
      <LabelRule active={props.active} />
    </Box>
  );
}

// Hints from fullest to shortest. The first that fits is shown whole, so a
// hint is never cut off halfway.
export function hintFor(width, approval) {
  const join = list => list.join(`  ${g.sep}  `);
  const sets = approval
    ? [['enter to choose', 'y yes', 'n no', 'd full view', 'esc to deny'], ['enter choose', 'd full view', 'esc deny'], ['enter choose', 'esc deny']]
    : [['/ for commands', 'esc to stop', 'ctrl+c twice to quit'], ['/ commands', 'esc stop', '^C twice quits'], ['/ commands', 'esc stop']];
  return sets.map(join).find(text => text.length <= width) || '';
}

export function Footer({approval, notice}) {
  const {width} = useLayout();
  return (
    <Text color={notice ? WARN : undefined} dimColor={!notice}>
      {notice ? clip(notice, width) : hintFor(width, approval)}
    </Text>
  );
}
