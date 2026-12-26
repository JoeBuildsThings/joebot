// Context budget helpers. Token counts are estimates: code and JSON run
// denser than prose, so 3.2 chars per token errs on the safe side.
const CHARS_PER_TOKEN = 3.2;
// Tool outputs are never cut below this many characters, and the newest few
// are the last to be cut.
const SHORT_OUTPUT = 400;
const RECENT_OUTPUTS = 3;
// A long task keeps this many of its newest steps while anything else can go.
const RECENT_STEPS = 3;
const STEPS_NOTE_CHARS = 1200;

export function estimateTokens(text) {
  return Math.ceil(String(text ?? '').length / CHARS_PER_TOKEN);
}

function messageTokens(message) {
  return estimateTokens(JSON.stringify(message)) + 4;
}

export function totalTokens(messages) {
  return messages.reduce((sum, message) => sum + messageTokens(message), 0);
}

// Keep the start and end of a long string, replacing the middle with a note
// that says how much was removed. The result never exceeds limit chars.
export function headTail(text, limit) {
  const value = String(text ?? '');

  if (value.length <= limit) {
    return value;
  }

  const noteFor = cut => `\n[cut ${cut} of ${value.length} chars from the middle]\n`;
  const room = Math.max(0, limit - noteFor(value.length).length);
  const head = Math.ceil(room * 0.6);
  const tail = room - head;
  const cut = value.length - head - tail;

  return value.slice(0, head) + noteFor(cut) + (tail ? value.slice(-tail) : '');
}

const ITEMS_NOTE = /^\[cut \d+ of \d+ items from the middle\]$/;

function shrinkArray(list, ratio) {
  const original = list.originalLength || list.length;
  const items = list.filter(item => !(typeof item === 'string' && ITEMS_NOTE.test(item)));
  const keep = Math.max(2, Math.floor(items.length * ratio));

  if (keep >= items.length) {
    return list;
  }

  const head = Math.ceil(keep / 2);
  const tail = keep - head;
  const kept = [
    ...items.slice(0, head),
    `[cut ${original - keep} of ${original} items from the middle]`,
    ...items.slice(items.length - tail)
  ];

  Object.defineProperty(kept, 'originalLength', {value: original});
  return kept;
}

// Find the biggest string or array inside a JSON value, by serialized size.
function largestNode(value, holder = null, key = null, best = {size: -1}) {
  if (typeof value === 'string' || Array.isArray(value)) {
    const size = JSON.stringify(value).length;

    if (holder && size > best.size) {
      best = {size, holder, key, value};
    }
  }

  if (value && typeof value === 'object') {
    for (const [childKey, child] of Object.entries(value)) {
      best = largestNode(child, value, childKey, best);
    }
  }

  return best;
}

// Serialize a tool result for history, keeping valid JSON where possible.
// Large strings keep their head and tail, large arrays keep their first and
// last items, and both say how much was cut.
export function truncateToolResult(result, limit) {
  const serialized = JSON.stringify(result ?? null) ?? 'null';

  if (serialized.length <= limit) {
    return serialized;
  }

  const root = {value: JSON.parse(serialized)};

  if (Array.isArray(root.value)) {
    Object.defineProperty(root.value, 'originalLength', {value: root.value.length});
  }

  for (let pass = 0; pass < 40; pass++) {
    const size = JSON.stringify(root.value).length;

    if (size <= limit) {
      return JSON.stringify(root.value);
    }

    const node = largestNode(root.value, root, 'value');

    if (!node.holder) {
      break;
    }

    const excess = size - limit;

    if (typeof node.value === 'string') {
      const target = Math.max(120, node.value.length - excess - 80);

      if (target >= node.value.length) {
        break;
      }

      node.holder[node.key] = headTail(node.value, target);
    } else {
      const ratio = Math.max(0, (node.size - excess - 80) / node.size);
      const shrunk = shrinkArray(node.value, Math.min(ratio, 0.9));

      if (shrunk.length >= node.value.length) {
        break;
      }

      node.holder[node.key] = shrunk;
    }
  }

  const fallback = JSON.stringify(root.value);
  return fallback.length <= limit ? fallback : headTail(serialized, limit);
}

function splitTurns(messages) {
  const turns = [];

  for (const message of messages) {
    if (message.role === 'user' || turns.length === 0) {
      turns.push([]);
    }

    turns[turns.length - 1].push(message);
  }

  return turns;
}

// The checklist in an update_tasks call, with anything odd left out.
export function readTasks(args) {
  return (Array.isArray(args?.tasks) ? args.tasks : [])
    .filter(item => typeof item?.task === 'string' && item.task.trim())
    .slice(0, 20)
    .map(({task, status}) => ({task: headTail(task.replace(/\s+/g, ' ').trim(), 120), status: ['doing', 'done'].includes(status) ? status : 'waiting'}));
}

// The newest checklist in these messages, so that a task which has outgrown
// the context still knows where it is.
function checklist(messages) {
  const newest = messages.flatMap(message => message.tool_calls || []).findLast(call => call.function.name === 'update_tasks');
  try {
    const tasks = readTasks(JSON.parse(newest.function.arguments));
    return tasks.length ? ` Your checklist: ${tasks.map(({task, status}) => `${task} (${status})`).join('; ')}.` : '';
  } catch {
    return '';
  }
}

// What a step that is left out did, one line for each call.
function describeStep([message, ...results]) {
  return (message.tool_calls || []).map(call => {
    let args = {};
    try {
      args = JSON.parse(call.function.arguments) || {};
    } catch {}
    const target = args.path || args.command || args.query || args.pattern || args.name || args.fact || '';
    const outcome = results.find(result => result.tool_call_id === call.id)?.content || '';
    const failed = /^\{"error":|"success":false/.test(outcome) ? ' (failed)' : '';
    return `${call.function.name} ${headTail(String(target).replace(/\s+/g, ' '), 80)}`.trim() + failed;
  });
}

function stepsNote(gone, tasks) {
  return (
    headTail(
      `[Context note: ${gone.length} earlier steps of this task were left out to fit. Oldest first: ${gone.flat().join('; ')}. Read a file again if you need what is in it.`,
      STEPS_NOTE_CHARS
    ) + `${headTail(tasks, STEPS_NOTE_CHARS)}]`
  );
}

// Return a copy of messages with its old parts trimmed towards budgetTokens.
// Oldest whole turns go first, so tool calls always stay paired with their
// results. If the newest turn alone is still too big, its older tool outputs
// are cut down, as the model has already used them. This is as far as saved
// history is trimmed. fitMessages does the rest, for one request at a time.
export function trimHistory(messages, budgetTokens) {
  const turns = splitTurns(messages.map(message => ({...message})));
  const dropped = [];

  const noteChars = 600;
  const reserve = totalTokens(turns.flat()) > budgetTokens ? estimateTokens('x'.repeat(noteChars)) : 0;

  while (turns.length > 1 && totalTokens(turns.flat()) > budgetTokens - reserve) {
    dropped.push(turns.shift());
  }

  if (dropped.length && turns[0][0]?.role === 'user') {
    const asked = dropped
      .map(turn => turn[0])
      .filter(message => message.role === 'user' && typeof message.content === 'string')
      .map(message => `"${headTail(message.content.replace(/\s+/g, ' '), 90)}"`);
    const note = headTail(
      `[Context note: ${dropped.length} earlier turns were trimmed to fit. Earlier user messages, oldest first: ${asked.join('; ')}]`,
      noteChars
    );
    turns[0][0] = {...turns[0][0], content: `${note}\n\n${turns[0][0].content}`};
  }

  const kept = turns.flat();

  for (const message of outputsIn(kept).slice(0, -RECENT_OUTPUTS)) {
    if (totalTokens(kept) <= budgetTokens) {
      break;
    }
    if (message.content.length > SHORT_OUTPUT) {
      cutOutput(message, totalTokens(kept) - budgetTokens);
    }
  }

  return kept;
}

function outputsIn(messages) {
  return messages.filter(message => message.role === 'tool' && typeof message.content === 'string');
}

function cutOutput(message, excessTokens) {
  const excessChars = excessTokens * CHARS_PER_TOKEN * 1.1;
  message.content = headTail(message.content, Math.max(SHORT_OUTPUT, Math.floor(message.content.length - excessChars)));
}

// Return a copy of messages that fits budgetTokens, for one request. A long
// task is a single turn, so when that alone is too big its oldest steps are
// left out, and the model is told what they did. A step goes whole: services
// refuse a call without its result, or without the reasoning behind it. Only
// the newest step always stays, because the model is waiting for its results.
export function fitMessages(messages, budgetTokens) {
  const kept = trimHistory(messages, budgetTokens);
  const first = kept.findIndex(message => message.role === 'assistant');

  if (totalTokens(kept) <= budgetTokens || first < 1) {
    return kept;
  }

  const start = kept.slice(0, first);
  const task = start.at(-1);
  const asked = task.content;
  const steps = [];
  for (const message of kept.slice(first)) {
    if (message.role === 'assistant') {
      steps.push([]);
    }
    steps.at(-1).push(message);
  }

  const gone = [];
  const tasks = checklist(kept);
  const leaveOut = keep => {
    const sizes = steps.map(totalTokens);
    let size = sizes.reduce((sum, item) => sum + item, 0);
    while (steps.length > keep && totalTokens(start) + size > budgetTokens) {
      gone.push(describeStep(steps.shift()));
      size -= sizes.shift();
      task.content = `${asked}\n\n${stepsNote(gone, tasks)}`;
    }
  };

  leaveOut(RECENT_STEPS);

  for (let pass = 0; pass < 12; pass++) {
    const excess = totalTokens(start) + totalTokens(steps.flat()) - budgetTokens;
    const [largest] = outputsIn(steps.flat()).sort((a, b) => b.content.length - a.content.length);

    if (excess <= 0 || !largest || largest.content.length <= SHORT_OUTPUT) {
      break;
    }

    cutOutput(largest, excess);
  }

  leaveOut(1);

  return [...start, ...steps.flat()];
}
