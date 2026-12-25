// A chat as people see it. Each message is one item: what was typed, the steps
// taken for it with how each went, and the reply. The terminal draws items as
// they grow, saved chats hold them, and the web page shows the same ones.
import {detailOfEvent} from './describe.js';

const MAX_ARGUMENT_CHARS = 200;

function sameCall(a, b) {
  return a.tool === b.tool && JSON.stringify(a.arguments || {}) === JSON.stringify(b.arguments || {});
}

// The steps so far plus one event from the agent. A step that ended takes the
// place of its own start, so each call is one row.
export function addEvent(steps, event) {
  if (event.phase !== 'completed' && event.phase !== 'denied') {
    return [...steps, event];
  }
  const open = matches => steps.findLastIndex(step => step.phase === 'requested' && matches(step));
  const same = open(step => sameCall(step, event));
  const at = same >= 0 ? same : open(step => step.tool === event.tool);
  return at < 0 ? [...steps, event] : steps.with(at, event);
}

function shorten(args) {
  return Object.fromEntries(
    Object.entries(args || {}).map(([name, value]) => [
      name,
      typeof value === 'string' && value.length > MAX_ARGUMENT_CHARS ? `${value.slice(0, MAX_ARGUMENT_CHARS)}...` : value
    ])
  );
}

// An item as it is saved: what each step did and how it went, not everything
// it returned, which the chat's messages already hold.
export function compactItem({id, input, reply, events = []}) {
  return {
    id,
    input,
    reply,
    events: events.map(event =>
      event.phase === 'note'
        ? {phase: 'note', text: event.text}
        : {phase: event.phase, tool: event.tool, arguments: shorten(event.arguments), detail: detailOfEvent(event)}
    )
  };
}
