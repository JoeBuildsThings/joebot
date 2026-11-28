import React, {useEffect, useState} from 'react';
import {Box, Text} from 'ink';
import {platformName} from '../../server/platform.js';
import {g, ascii} from './glyphs.js';

export const ACCENT = '#4D9DFF';
export const CYAN = '#2EE6E6';
export const NAME = 'JOEBOT';
const BAND = '#262626';
const FRAMES = g.frames;

const LOGO = ascii ? ['J O E B O T'] : [
  ' ━┓ ┏━┓ ┏━━ ┏┓  ┏━┓ ━┳━',
  '  ┃ ┃ ┃ ┣━  ┣┻┓ ┃ ┃  ┃ ',
  '┗━┛ ┗━┛ ┗━━ ┗━┛ ┗━┛  ┃ '
];

export const COMMANDS = [
  ['/help', 'Show commands'],
  ['/status', 'Agent, provider and model'],
  ['/model', 'Show or pick the model, like /model 2'],
  ['/tools', 'Tools and approval rules'],
  ['/permissions', 'Approvals for this session'],
  ['/revoke', 'Clear session approvals'],
  ['/memory', 'Saved memories'],
  ['/skills', 'Saved skills'],
  ['/chats', 'Recent chats'],
  ['/resume', 'Go back to a chat, like /resume 1'],
  ['/new', 'Start a fresh chat'],
  ['/compact', 'Context size'],
  ['/doctor', 'Diagnostics'],
  ['/clear', 'Clear the screen and chat'],
  ['/exit', 'Quit']
];

export const APPROVAL_LABELS = {
  once: 'Yes, once',
  session: 'Yes, and do not ask again this session',
  deny: 'No'
};

const SHORT_LABELS = {once: 'once', session: 'session', deny: 'no'};

function width() {
  return process.stdout.columns || 40;
}

function clip(value, max) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? text.slice(0, max) + g.ellipsis : text;
}

export function argsOf(request) {
  return request?.arguments || request?.args || request?.input || {};
}

export function toolLabel(tool, args) {
  const a = args || {};
  switch (tool) {
    case 'read_file':
      return `Read(${clip(a.path, 50)})`;
    case 'list_files':
      return `List(${clip(a.path || '.', 50)})`;
    case 'search_code':
      return `Search(${clip(a.query, 40)})`;
    case 'web_search':
      return `Web(${clip(a.query, 40)})`;
    case 'write_file':
      return `Write(${clip(a.path, 50)})`;
    case 'run_command':
      return `Run(${clip(a.command, 50)})`;
    case 'use_skill':
      return 'Skill(' + clip(a.name, 40) + ')';
    case 'save_skill':
      return 'Save skill(' + clip(a.name, 40) + ')';
    case 'remember':
      return 'Remember';
    case 'forget':
      return 'Forget';
    default:
      return clip(tool, 40);
  }
}

export function Welcome() {
  return (
    <Box flexDirection="column" marginBottom={1}>
      <Box
        borderStyle={g.border}
        borderColor={ACCENT}
        paddingX={2}
        flexDirection="column"
      >
        {LOGO.map((line, i) => (
          <Text key={i} color={CYAN} bold>
            {line}
          </Text>
        ))}
        <Text> </Text>
        <Text bold>Welcome to {NAME}</Text>
        <Text dimColor>{'Your personal AI for ' + platformName}</Text>
        <Text dimColor>{process.cwd()}</Text>
      </Box>
      <Text dimColor>{`/ for commands ${g.sep} esc to stop ${g.sep} ctrl+c to quit`}</Text>
    </Box>
  );
}

export function Band({text}) {
  const w = width();
  const line = ` ${String(text).replace(/\s+/g, ' ')} `;
  const cols = Math.max(10, w - 1);
  const size = Math.ceil(line.length / cols) * cols;
  return <Text backgroundColor={BAND}>{line.padEnd(size)}</Text>;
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
      return text ? `Read ${text.split('\n').length} lines` : 'Read';
    case 'list_files':
      return list ? `${list.length} entries` : 'Listed';
    case 'search_code':
      return list ? `${list.length} matches` : 'Searched';
    case 'web_search':
      return list ? `${list.length} results` : 'Searched';
    case 'write_file':
      return 'Written';
    case 'run_command': {
      const code = result.exitCode ?? result.code ?? result.status;
      const line = text.trim().split('\n')[0] || '';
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
  const errorText =
    result && typeof result === 'object' && result.error
      ? String(result.error)
      : '';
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
  if (event.phase === 'note') {
    return (
      <Box>
        <Text color={ACCENT}>{g.dot} </Text>
        <Text>{event.text}</Text>
      </Box>
    );
  }
  const label = toolLabel(event.tool, event.arguments);
  const detail = detailOfEvent(event);
  const failed = detail === 'Denied' || detail.startsWith('Error');
  return (
    <Box flexDirection="column">
      <Text>
        <Text color={failed ? 'red' : ACCENT}>{g.dot} </Text>
        <Text bold>{label}</Text>
      </Text>
      <Text dimColor>{`  ${g.elbow}  ` + clip(detail, width() - 8)}</Text>
    </Box>
  );
}

const FENCE = '\x60\x60\x60';
const CODE_COLOR = '#E5C07B';

function Inline({text}) {
  const parts = String(text).split('\x60');
  return (
    <Text>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <Text key={i} color={CYAN}>
            {part}
          </Text>
        ) : (
          part
        )
      )}
    </Text>
  );
}

function Reply({text}) {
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
  return (
    <Box flexDirection="column" flexGrow={1}>
      {blocks.map((block, i) =>
        block.rows ? (
          <Box
            key={i}
            flexDirection="column"
            borderStyle={g.border}
            borderColor="gray"
            paddingX={1}
          >
            <Text dimColor>{block.lang || 'code'}</Text>
            {block.rows.map((row, j) => (
              <Text key={j} color={CODE_COLOR}>
                {row || ' '}
              </Text>
            ))}
          </Box>
        ) : block.line.startsWith('#') ? (
          <Text key={i} bold>
            {block.line.replace(/^#+\s*/, '')}
          </Text>
        ) : (
          <Inline key={i} text={block.line || ' '} />
        )
      )}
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
  const [tick, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick(t => t + 1), 150);
    return () => clearInterval(timer);
  }, []);
  const seconds = Math.floor((tick * 150) / 1000);
  return (
    <Text>
      <Text color={CYAN}>{FRAMES[tick % FRAMES.length]} </Text>
      <Text dimColor>
        {label} {seconds}s
      </Text>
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
  const screen = process.stdout.rows || 24;
  const avail = Math.max(4, screen - 8);
  const events = item.events || [];
  const showTools =
    paused || avail < 9 ? 0 : Math.min(events.length, avail >= 20 ? 2 : 1);
  const budget = paused ? 0 : Math.max(0, Math.min(14, avail - 2 - showTools * 3));
  const w = Math.max(10, width() - 4);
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
      <Text dimColor>{`${g.prompt} ` + clip(item.input, w)}</Text>
      {shown.map((event, i) => (
        <ToolLine key={i} event={event} />
      ))}
      {tail.map((r, i) => (
        <Text key={i} color={r.code ? CODE_COLOR : undefined}>
          {'  ' + r.row}
        </Text>
      ))}
      {paused ? null : <Working label="Working" />}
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
      {more > 0 ? <Text dimColor>{`[${more} more lines, press d to show all]`}</Text> : null}
    </Box>
  );
}

export function ApprovalCard({approval, decisions, choice, showDetail}) {
  const args = argsOf(approval);
  const risky = approval.tool === 'run_command';
  const screen = process.stdout.rows || 24;
  if (screen < 22) {
    const labels = decisions.map((decision, i) => `${i + 1} ${SHORT_LABELS[decision]}`);
    return (
      <Box
        flexDirection="column"
        borderStyle={g.border}
        borderColor="yellow"
        paddingX={1}
        marginBottom={1}
      >
        <Text bold color="yellow">
          {risky ? 'Run this command?' : `Allow ${toolLabel(approval.tool, args)}?`}
        </Text>
        <ApprovalBody approval={approval} showDetail={showDetail} />
        <Text>
          {labels.map((label, i) => (
            <Text key={i} color={i === choice ? ACCENT : undefined} bold={i === choice}>
              {label}
              {i < labels.length - 1 ? '   ' : ''}
            </Text>
          ))}
        </Text>
      </Box>
    );
  }
  return (
    <Box
      flexDirection="column"
      borderStyle={g.border}
      borderColor="yellow"
      paddingX={1}
      marginBottom={1}
    >
      <Text bold color="yellow">
        {risky ? 'Run this command?' : 'Allow this action?'}
      </Text>
      {risky ? null : <Text>{toolLabel(approval.tool, args)}</Text>}
      <ApprovalBody approval={approval} showDetail={showDetail} />
      {decisions.map((decision, i) => (
        <Text key={decision} color={i === choice ? ACCENT : undefined}>
          {i === choice ? `${g.prompt} ` : '  '}
          {i + 1}. {APPROVAL_LABELS[decision]}
        </Text>
      ))}
      <Text dimColor>
        {`enter select ${g.sep} y once${decisions.includes('session') ? ` ${g.sep} a session` : ''} ${g.sep} n deny ${g.sep} d show all`}
      </Text>
    </Box>
  );
}

export function CommandMenu({matches, selected}) {
  if (!matches.length) {
    return null;
  }
  const start = Math.max(0, Math.min(selected - 2, matches.length - 6));
  const view = matches.slice(start, start + 6);
  return (
    <Box flexDirection="column">
      {view.map(([name, description], i) => {
        const active = start + i === selected;
        return (
          <Text key={name} color={active ? ACCENT : undefined} dimColor={!active}>
            {name.padEnd(14)} {description}
          </Text>
        );
      })}
    </Box>
  );
}

export function Prompt({text, cursor, active, placeholder}) {
  const before = text.slice(0, cursor);
  const at = text.slice(cursor, cursor + 1);
  const after = text.slice(cursor + 1);
  return (
    <Box>
      <Text color={ACCENT} bold>{g.prompt} </Text>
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

export function Rule() {
  return <Text dimColor>{g.rule.repeat(Math.max(10, width() - 1))}</Text>;
}

export function Footer({provider, model, context, approval, notice}) {
  const status = [provider, model, context ? `${context} msgs` : null]
    .filter(Boolean)
    .join(` ${g.sep} `);
  return (
    <Box flexDirection="column">
      <Text dimColor>
        {notice
          ? notice
          : approval
          ? `enter to select ${g.sep} esc to deny`
          : `/ commands ${g.sep} esc stop ${g.sep} ctrl+c quit`}
      </Text>
      {status ? <Text dimColor>{status}</Text> : null}
    </Box>
  );
}
