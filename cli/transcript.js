// A chat as people see it. Each message is one item: what was typed, the steps
// taken for it with how each went, and the reply. The terminal draws items as
// they grow, saved chats hold them, and the web page shows the same ones.
import {detailOfEvent, stateOf, targetOf} from './describe.js';
import {saveSession} from './sessions.js';
import {readTasks} from '../server/ai/context.js';

const MAX_ARGUMENT_CHARS = 200;
const UNFINISHED = 'JOEBOT closed before this was finished. Say continue, and it goes on from here.';

function sameCall(a, b) {
  return a.tool === b.tool && JSON.stringify(a.arguments || {}) === JSON.stringify(b.arguments || {});
}

// The steps so far plus one event from the agent. A step that ended takes the
// place of its own start, so each call is one row. A helper at work changes
// what its row says, and only the newest checklist is kept.
export function addEvent(steps, event) {
  if (event.phase === 'requested' && event.tool === 'update_tasks') {
    return [...steps.filter(step => step.tool !== 'update_tasks'), event];
  }
  if (!['progress', 'completed', 'denied'].includes(event.phase)) {
    return [...steps, event];
  }
  const open = matches => steps.findLastIndex(step => step.phase === 'requested' && matches(step));
  const same = open(step => sameCall(step, event));
  const at = same >= 0 ? same : open(step => step.tool === event.tool);
  if (event.phase === 'progress') {
    return at < 0 ? steps : steps.with(at, {...steps[at], detail: event.detail});
  }
  return at < 0 ? [...steps, event] : steps.with(at, event);
}

// The reply is the end of the last task too, and models rarely spend another
// request on saying so. Anything else left open stays open, and so does all of
// it when the work was stopped or cut off.
export function closeChecklist(steps, {stopped, notice} = {}) {
  if (stopped || notice) {
    return steps;
  }
  const at = steps.findLastIndex(step => step.tool === 'update_tasks');
  const tasks = readTasks(steps[at]?.arguments);
  if (tasks.at(-1)?.status !== 'doing' || tasks.slice(0, -1).some(({status}) => status !== 'done')) {
    return steps;
  }
  return steps.with(at, {...steps[at], phase: 'completed', arguments: {tasks: tasks.map(task => ({...task, status: 'done'}))}, result: {done: tasks.length, left: 0}});
}

function shorten(args) {
  return Object.fromEntries(
    Object.entries(args || {}).map(([name, value]) => [
      name,
      typeof value === 'string' && value.length > MAX_ARGUMENT_CHARS ? `${value.slice(0, MAX_ARGUMENT_CHARS)}...` : value
    ])
  );
}

function compactEvent(event) {
  if (event.phase === 'note') {
    return {phase: 'note', text: event.text};
  }
  // Read back later, a step that never got further than this did not finish.
  const cut = stateOf(event) === 'running';
  return {
    phase: event.phase,
    tool: event.tool,
    target: String(targetOf(event) ?? '').slice(0, MAX_ARGUMENT_CHARS),
    arguments: shorten(event.arguments),
    detail: cut ? 'Not finished' : detailOfEvent(event),
    state: cut ? 'failed' : stateOf(event)
  };
}

// An item as it is saved: what each step did and how it went, not everything
// it returned, which the chat's messages already hold.
export function compactItem({id, input, reply, events = []}) {
  return {id, input, reply, events: events.map(compactEvent)};
}

// The reply as it is shown, with what went wrong said after it.
export function replyText({reply, notice}) {
  const text = reply || 'The model sent an empty reply. Try again, or choose another model with /model in the terminal.';
  if (!notice) {
    return text;
  }
  // Close a code block that was cut in half, or the notice lands in it.
  const open = (text.match(/^\s*```/gm) || []).length % 2;
  return `${text}${open ? '\n```' : ''}\n\n${notice}`;
}

// Saves a chat as it stands: when a message is sent, after each step of it,
// and with its reply, so a killed terminal loses little. live is the message
// still being worked on. place is {number, updated, created} and is brought
// up to date. Returns {problem}, or {forkedFrom} when it got a new number.
export function saveChat(place, {items, live = null, messages, meta}) {
  const all = [...items.filter(item => item.input), ...(live ? [{...live, reply: UNFINISHED}] : [])];
  if (!all.length) {
    return {};
  }
  const {problem, forked, ...saved} = saveSession({
    ...place,
    title: String(all[0].input).replace(/\s+/g, ' ').slice(0, 48),
    folder: process.cwd(),
    meta,
    messages,
    items: all.map(compactItem)
  });
  if (problem) {
    return {problem};
  }
  const forkedFrom = forked ? place.number : null;
  Object.assign(place, saved);
  return {forkedFrom};
}
