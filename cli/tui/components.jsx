import React, {createContext, useContext, useEffect, useState} from 'react';
import {Box, Text} from 'ink';
import os from 'os';
import fs from 'fs';
import {g, ascii} from './glyphs.js';
import models from '../../server/config/models.js';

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
const BAND = '#262626';
const CODE_COLOR = '#E5C07B';
const WARN = 'yellow';

// Below this width the layout goes compact: no boxed header or prompt,
// unboxed code blocks and a short footer. Phones in portrait sit at 40 to 60.
export const COMPACT_BELOW = 60;

export function layoutFor(columns, rows) {
  const cols = Math.max(20, columns || 80);
  // One spare column: filling the last column makes some terminals wrap early.
  return {cols, rows: rows || 24, compact: cols < COMPACT_BELOW, width: cols - 1};
}

export const LayoutContext = createContext(layoutFor(process.stdout.columns, process.stdout.rows));

export function useLayout() {
  return useContext(LayoutContext);
}

export const COMMANDS = [
  ['/help', 'Show commands and keys'],
  ['/model', 'List or reorder models'],
  ['/usage', 'Show free requests left today'],
  ['/status', 'Show model and context size'],
  ['/chats', 'List recent chats'],
  ['/resume', 'Reopen a chat: /resume 1'],
  ['/new', 'Start a new chat'],
  ['/tools', 'List tools and approvals'],
  ['/permissions', 'List session approvals'],
  ['/revoke', 'Clear session approvals'],
  ['/memory', 'List saved memories'],
  ['/skills', 'List installed skills'],
  ['/doctor', 'Check setup and keys'],
  ['/clear', 'Clear screen, start fresh'],
  ['/exit', 'Quit JOEBOT']
];

// Every key is on a normal keyboard and on the Termux extra keys row
// (ESC, CTRL, TAB, arrows, HOME, END). Nothing needs a function key.
export const KEYS = [
  ['Enter', 'Send'],
  ['Esc', 'Stop the reply, or clear the line'],
  ['Ctrl+C', 'Cancel; press twice to quit'],
  ['Up, Down', 'Browse history or the / menu'],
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

const SHORT_LABELS = {once: 'yes', session: 'session', deny: 'no'};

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

export function toolLabel(tool, args, max = 50) {
  const a = args || {};
  switch (tool) {
    case 'read_file':
      return `Read(${clip(a.path, max)})`;
    case 'list_files':
      return `List(${clip(a.path || '.', max)})`;
    case 'search_code':
      return `Search(${clip(a.query, max)})`;
    case 'web_search':
      return `Web(${clip(a.query, max)})`;
    case 'write_file':
      return `Write(${clip(a.path, max)})`;
    case 'run_command':
      return `Run(${clip(a.command, max)})`;
    case 'use_skill':
      return `Skill(${clip(a.name, max)})`;
    case 'save_skill':
      return `Save skill(${clip(a.name, max)})`;
    case 'use_composio':
      return `Composio(${clip(a.action || a.request, max)})`;
    case 'remember':
      return 'Remember';
    case 'forget':
      return 'Forget';
    default:
      return clip(tool, max);
  }
}

// JOEBOT's sprite in one solid colour, beside the facts that matter at
// startup: name and version, the model it will try first, and the folder.
function Mascot() {
  return (
    <Box flexDirection="column" flexShrink={0}>
      {g.mascot.map((line, i) => (
        <Text key={i} color={ACCENT}>
          {line}
        </Text>
      ))}
    </Box>
  );
}

function HeaderText({room}) {
  const first = models.all[0];
  return (
    <Box flexDirection="column" width={room}>
      <Text>
        <Text color={CYAN} bold>
          {NAME}
        </Text>
        <Text dimColor>{VERSION ? ` v${VERSION}` : ''}</Text>
      </Text>
      <Text dimColor>{clip(`OpenRouter ${g.sep} ${first.model}`, room)}</Text>
      <Text dimColor>{clip(shortPath(process.cwd()), room)}</Text>
    </Box>
  );
}

export function Welcome() {
  const {compact, width} = useLayout();
  const sprite = g.mascot[0].length;

  if (compact) {
    return (
      <Box flexDirection="column" marginBottom={1}>
        <Box>
          <Mascot />
          <Box marginLeft={2}>
            <HeaderText room={Math.max(10, width - sprite - 2)} />
          </Box>
        </Box>
        <Text> </Text>
        <Text dimColor>{clip(`At your service, sir. Type / for commands.`, width)}</Text>
      </Box>
    );
  }

  const box = Math.min(width, 64);
  return (
    <Box flexDirection="column" marginBottom={1}>
      <Box borderStyle={g.border} borderColor={ACCENT} paddingX={2} width={box}>
        <Mascot />
        <Box marginLeft={3}>
          <HeaderText room={box - sprite - 9} />
        </Box>
      </Box>
      <Text dimColor>{`  At your service, sir. Type / for commands, or /help for keys.`}</Text>
    </Box>
  );
}

// Word wrap with a hanging indent, so a long message stays lined up under
// its first word instead of running back to column 0 on narrow screens.
export function bandLines(text, width) {
  const lead = ` ${g.prompt} `;
  const room = Math.max(8, width - lead.length - 1);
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
  return rows.map((line, i) => ((i ? ' '.repeat(lead.length) : lead) + line).padEnd(width));
}

export function Band({text}) {
  const {width} = useLayout();
  return (
    <Box flexDirection="column">
      {bandLines(text, width).map((line, i) => (
        <Text key={i} backgroundColor={BAND}>
          {line}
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

function summarize(event) {
  const result = event.result;
  if (result == null) {
    return 'Done';
  }
  const list = firstList(result);
  const text = textOf(result);
  switch (event.tool) {
    case 'read_file':
      return text ? `Read ${count(text.split('\n').length, 'line')}` : 'Read';
    case 'list_files':
      return list ? count(list.length, 'entry', 'entries') : 'Listed';
    case 'search_code':
      return list ? count(list.length, 'match', 'matches') : 'Searched';
    case 'web_search':
      return list ? count(list.length, 'result') : 'Searched';
    case 'write_file':
      return 'Written';
    case 'run_command': {
      const code = result.exitCode ?? result.code ?? result.status;
      // A failure's reason is usually on stderr; prefer the line naming it.
      const errors = code ? String(result.stderr || '').split('\n').map(l => l.trim()).filter(Boolean) : [];
      const line = errors.find(l => /error/i.test(l)) || errors[0] || text.trim().split('\n')[0] || '';
      return [code !== undefined ? `exit ${code}` : 'Done', clip(line, 50)]
        .filter(Boolean)
        .join(` ${g.sep} `);
    }
    case 'use_skill':
      return 'Skill loaded';
    case 'save_skill':
      return 'Skill saved';
    case 'remember':
      return 'Saved';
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

function ToolLine({event}) {
  const {width} = useLayout();
  if (event.phase === 'note') {
    return (
      <Box>
        <Text color={ACCENT}>{g.dot} </Text>
        <Prose text={event.text} width={width - 2} />
      </Box>
    );
  }
  const detail = detailOfEvent(event);
  const failed = detail === 'Denied' || detail.startsWith('Error');
  return (
    <Box flexDirection="column">
      <Text>
        <Text color={failed ? 'red' : ACCENT}>{g.dot} </Text>
        <Text bold>{toolLabel(event.tool, event.arguments, Math.max(10, width - 12))}</Text>
      </Text>
      <Text dimColor>{`  ${g.elbow}  ${clip(detail, Math.max(10, width - 6))}`}</Text>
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

function CodeBlock({block}) {
  const {compact, width} = useLayout();
  const label = block.lang || 'code';
  const inner = width - 2;
  if (compact) {
    return (
      <Box flexDirection="column">
        <Text dimColor>{`${g.bar} ${label}`}</Text>
        {codeRows(block.rows, Math.max(8, inner - 4)).map((row, j) => (
          <Text key={j}>
            <Text dimColor>{`${g.bar} `}</Text>
            <Text color={CODE_COLOR}>{row || ' '}</Text>
          </Text>
        ))}
      </Box>
    );
  }
  return (
    <Box flexDirection="column" borderStyle={g.border} borderColor="gray" paddingX={1} width={inner}>
      <Text dimColor>{label}</Text>
      {codeRows(block.rows, Math.max(8, inner - 6)).map((row, j) => (
        <Text key={j} color={CODE_COLOR}>
          {row || ' '}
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
          return <CodeBlock key={i} block={block} />;
        }
        const line = block.line;
        // Table separator rows are only dashes and pipes; the rows read fine without them.
        if (/^\s*\|?(\s*:?-{3,}:?\s*\|)+\s*(:?-{3,}:?)?\s*$/.test(line)) {
          return null;
        }
        if (/^#{1,6}\s/.test(line)) {
          return (
            <Text key={i} bold color={CYAN}>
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
  return (
    <Box flexDirection="column" marginBottom={1}>
      <Band text={item.input} />
      {(item.events || []).map((event, i) => (
        <ToolLine key={i} event={event} />
      ))}
      {item.reply ? (
        <Box>
          <Text color={ACCENT}>{g.dot} </Text>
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
  const showTools = paused || avail < 9 ? 0 : Math.min(events.length, avail >= 20 ? 2 : 1);
  const budget = paused ? 0 : Math.max(0, Math.min(14, avail - 2 - showTools * 3));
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
      <Band text={item.input} />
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

// What the user is approving. Shell commands are always shown in full up to
// PREVIEW_LINES, with a count of anything beyond, so nothing is hidden.
function approvalLines(tool, args, showAll) {
  let lines;
  if (tool === 'run_command') {
    lines = String(args.command || '').split('\n');
  } else if (tool === 'write_file') {
    lines = [String(args.path || ''), ...String(args.content || '').split('\n')];
  } else {
    lines = JSON.stringify(args, null, 1).split('\n');
  }
  const limit = showAll ? lines.length : tool === 'write_file' ? 7 : PREVIEW_LINES;
  const shown = lines.slice(0, limit);
  const more = lines.length - shown.length;
  return {shown, more};
}

function ApprovalBody({approval, showDetail}) {
  const {shown, more} = approvalLines(approval.tool, argsOf(approval), showDetail);
  return (
    <Box flexDirection="column">
      {shown.map((line, i) => (
        <Text key={i} color={approval.tool === 'run_command' ? CYAN : undefined} wrap="wrap">
          {line || ' '}
        </Text>
      ))}
      {more > 0 ? <Text dimColor>{`${more} more lines. Press d to see them all.`}</Text> : null}
    </Box>
  );
}

export function ApprovalCard({approval, decisions, choice, showDetail}) {
  const {compact, rows, width} = useLayout();
  const args = argsOf(approval);
  const risky = approval.tool === 'run_command';
  const title = risky ? 'Run this command?' : `Allow ${toolLabel(approval.tool, args, Math.max(10, width - 20))}?`;
  const short = compact || rows < 22;

  const options = short ? (
    <Text>
      {decisions.map((decision, i) => (
        <Text key={decision} color={i === choice ? ACCENT : undefined} bold={i === choice}>
          {`${i + 1} ${SHORT_LABELS[decision]}`}
          {i < decisions.length - 1 ? '   ' : ''}
        </Text>
      ))}
    </Text>
  ) : (
    <Box flexDirection="column">
      {decisions.map((decision, i) => (
        <Text key={decision} color={i === choice ? ACCENT : undefined}>
          {i === choice ? `${g.prompt} ` : '  '}
          {i + 1}. {APPROVAL_LABELS[decision]}
        </Text>
      ))}
      <Text dimColor>
        {`enter choose ${g.sep} y yes${decisions.includes('session') ? ` ${g.sep} a session` : ''} ${g.sep} n no ${g.sep} d details`}
      </Text>
    </Box>
  );

  const body = (
    <>
      <Text bold color={WARN}>
        {title}
      </Text>
      <ApprovalBody approval={approval} showDetail={showDetail} />
      {options}
    </>
  );

  if (compact) {
    return (
      <Box flexDirection="column" marginBottom={1}>
        <Text color={WARN}>{g.rule.repeat(width)}</Text>
        {body}
      </Box>
    );
  }

  return (
    <Box flexDirection="column" borderStyle={g.border} borderColor={WARN} paddingX={1} marginBottom={1} width={width}>
      {body}
    </Box>
  );
}

export function CommandMenu({matches, selected}) {
  const {compact, width} = useLayout();
  if (!matches.length) {
    return null;
  }
  const pad = compact ? 12 : 14;
  const start = Math.max(0, Math.min(selected - 2, matches.length - 6));
  const view = matches.slice(start, start + 6);
  return (
    <Box flexDirection="column" paddingLeft={compact ? 0 : 2}>
      {view.map(([name, description], i) => {
        const active = start + i === selected;
        return (
          <Text key={name} color={active ? ACCENT : undefined} dimColor={!active}>
            {name.padEnd(pad)}
            {clip(description, Math.max(8, width - pad - 3))}
          </Text>
        );
      })}
    </Box>
  );
}

function PromptLine({text, cursor, active, placeholder}) {
  const before = text.slice(0, cursor);
  const at = text.slice(cursor, cursor + 1);
  const after = text.slice(cursor + 1);
  return (
    <Box>
      <Text color={active ? ACCENT : 'gray'} bold>{`${g.prompt} `}</Text>
      {text.length === 0 ? (
        <Text>
          <Text inverse={active}> </Text>
          <Text dimColor>{placeholder}</Text>
        </Text>
      ) : (
        <Text>
          {before}
          <Text inverse={active}>{at || ' '}</Text>
          {after}
        </Text>
      )}
    </Box>
  );
}

export function PromptBox(props) {
  const {compact, width} = useLayout();
  if (compact) {
    return (
      <Box flexDirection="column">
        <Rule />
        <PromptLine {...props} />
        <Rule />
      </Box>
    );
  }
  return (
    <Box borderStyle={g.border} borderColor={props.active ? ACCENT : 'gray'} paddingX={1} width={width}>
      <PromptLine {...props} />
    </Box>
  );
}

export function Rule() {
  const {width} = useLayout();
  return <Text dimColor>{g.rule.repeat(width)}</Text>;
}

export function Footer({status, approval, notice}) {
  const {compact, width} = useLayout();
  const hint = approval
    ? `enter choose ${g.sep} esc deny`
    : compact
      ? `/ cmds ${g.sep} esc stop ${g.sep} ^C twice quits`
      : `/ for commands ${g.sep} esc to stop ${g.sep} ctrl+c twice to quit`;
  const left = (
    <Text color={notice ? WARN : undefined} dimColor={!notice}>
      {clip(notice || hint, compact ? width : Math.max(10, width - status.length - 4))}
    </Text>
  );

  if (compact) {
    return (
      <Box flexDirection="column">
        {left}
        {status ? <Text dimColor>{clip(status, width)}</Text> : null}
      </Box>
    );
  }

  return (
    <Box width={width} justifyContent="space-between" paddingX={1}>
      {left}
      <Text dimColor>{status}</Text>
    </Box>
  );
}
