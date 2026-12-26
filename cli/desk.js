// The agent behind the web page. The terminal keeps what it shows in its own
// screen code. Here it is one plain object, view(), and every open page is
// told when it changes, so a page can be closed and opened again at any time.
import {randomUUID} from 'crypto';
import Agent from './agent.js';
import {QUIET_MS, decisionsFor, labelsFor, sessionKey} from './approvals.js';
import {COMMANDS} from './commands.js';
import {approvalLines, approvalTitle, changeWarning, detailOfEvent, stateOf, targetOf, toolParts, visible} from './describe.js';
import {startRequest} from './mcp.js';
import {reviewRequest} from './review.js';
import {deleteSession, listSessions, loadSession, shortPath, worksElsewhere} from './sessions.js';
import {addEvent, closeChecklist, replyText, saveChat} from './transcript.js';
import {readTasks} from '../server/ai/context.js';
import {isApproved, readServers} from '../server/mcp/config.js';
import {listServers, onServerChange, startServer, stopServer} from '../server/mcp/index.js';
import {undoLastChange} from '../server/tools/filesystem.js';
import {checkCommand, listCommands, onCommandEnd} from '../server/tools/shell.js';

// More than this in one card would freeze a slow phone. The page says how
// many lines it leaves out.
const MAX_CARD_ROWS = 3000;
const ACTS_ON_WORDS = new Set(['ask_user', 'explore', 'web_search', 'remember', 'forget']);

// Something the page asked for that cannot be done, in words for the user.
export class Refusal extends Error {
  constructor(message, status = 409) {
    super(message);
    this.status = status;
  }
}

function viewStep(event) {
  if (event.phase === 'note') {
    return {note: visible(event.text)};
  }
  return {
    verb: toolParts(event.tool, event.arguments)[0],
    target: visible(targetOf(event)),
    // Words are set as words, and paths and commands as code.
    words: ACTS_ON_WORDS.has(event.tool),
    detail: visible(detailOfEvent(event)),
    state: stateOf(event)
  };
}

// The checklist is drawn as a list of its own, not as a step.
const viewSteps = events => events.filter(event => event.tool !== 'update_tasks').map(viewStep);
const tasksIn = events => readTasks(events.findLast(event => event.tool === 'update_tasks')?.arguments);

function viewCard({id, request, key}) {
  const {tool, arguments: args = {}, change} = request;
  const [title, about] = approvalTitle(tool, args, change);
  const labels = labelsFor(request);
  const diff = Boolean(change && !change.binary);
  const rows = diff ? change.rows.map(row => ({...row, text: visible(row.text)})) : approvalLines(tool, args, true).shown;
  return {
    id,
    title,
    about,
    warning: changeWarning(change),
    kind: diff ? 'diff' : tool === 'run_command' ? 'command' : 'text',
    rows: rows.slice(0, MAX_CARD_ROWS),
    hidden: Math.max(0, rows.length - MAX_CARD_ROWS),
    choices: decisionsFor(key).map(decision => ({decision, label: labels[decision]}))
  };
}

export function createDesk({quietMs = QUIET_MS} = {}) {
  const listeners = new Set();
  // What the user said yes to until this page's server ends.
  const allowed = new Set();
  // The message being worked on, and the last change that can be undone.
  let job = null;
  let undoable = null;
  // An answer that could not be saved, so the page can show it all the same.
  let unsaved = null;
  // The chat last worked in, which is the one to come back to.
  let latest = null;

  const emit = event => listeners.forEach(listener => listener(event));
  const changed = () => emit({type: 'view', ...view()});

  function view() {
    return {
      live: job && {
        id: job.id,
        chat: job.place.number || null,
        input: job.input,
        steps: viewSteps(job.steps),
        tasks: tasksIn(job.steps),
        text: job.text,
        card: job.card && viewCard(job.card),
        question: job.question && {id: job.question.id, question: visible(job.question.question), options: job.question.options.map(visible)}
      },
      undo: undoable,
      running: listCommands().filter(command => command.running).length
    };
  }

  const agent = new Agent({
    onText(piece) {
      job.text += piece;
      emit({type: 'text', text: piece});
    },
    onReset() {
      job.text = '';
      changed();
    },
    onProgress: () => warn(save()),
    onTool(event) {
      // Words before a tool call belong above that step.
      if (event.phase === 'requested' && job.text.trim()) {
        job.steps = addEvent(job.steps, {phase: 'note', text: job.text.trim()});
        job.text = '';
      }
      job.steps = addEvent(job.steps, event);
      changed();
    },
    askUser: request =>
      new Promise(resolve => {
        job.question = {...request, id: randomUUID(), resolve};
        changed();
      }),
    async approveTool(request) {
      const key = sessionKey(request);
      if (key && allowed.has(key)) {
        return true;
      }
      const decision = await new Promise(resolve => {
        job.card = {id: randomUUID(), openedAt: Date.now(), request, key, resolve};
        changed();
      });
      if (decision === 'session') {
        allowed.add(key);
      }
      return decision !== 'deny';
    }
  });

  // Saves the chat as it stands, or with the finished item. Returns what went
  // wrong, if anything did.
  function save(item = null) {
    const isNew = !job.place.number;
    const {problem, forkedFrom} = saveChat(job.place, {
      messages: agent.messages,
      items: item ? [...job.items, item] : job.items,
      meta: job.meta,
      live: item ? null : {id: job.id, input: job.input, events: job.steps}
    });
    if (item) {
      unsaved = problem ? {chat: job.place.number, item} : null;
    }
    if (problem) {
      return problem;
    }
    latest = job.place.number;
    if (forkedFrom) {
      emit({type: 'note', text: 'This chat was changed in another window, so what you write here goes on as a chat of its own.'});
    }
    if (isNew || item || forkedFrom) {
      emit({type: 'chats'});
      changed();
    }
    return null;
  }

  // Says so once for each message, not after every step of it.
  function warn(problem) {
    if (problem && !job.warned) {
      job.warned = true;
      emit({type: 'note', text: `This chat could not be saved: ${problem}`});
    }
  }

  // Answers the message. A review sends the changes along, and only looks.
  async function answerMessage() {
    const isReview = job.review !== null;
    const input = isReview ? await reviewRequest(job.review) : job.input;
    if (!input) {
      return 'Nothing to review. There are no uncommitted changes here.';
    }
    if (job.stopped) {
      return 'Stopped.';
    }
    const result = await agent.ask(input, isReview ? {readOnly: true, said: ''} : {});
    job.meta = {provider: result.provider || job.meta.provider, model: result.model || job.meta.model};
    job.steps = closeChecklist(job.steps, result);
    return replyText(result);
  }

  async function work() {
    let reply;
    try {
      reply = await answerMessage();
    } catch (error) {
      reply = `Could not finish: ${error.message}`;
    }
    const files = job.steps.filter(event => ['write_file', 'edit_file'].includes(event.tool) && event.result?.bytesWritten !== undefined).map(event => event.arguments.path);
    warn(save({id: job.id, input: job.input, events: job.steps, reply}));
    if (files.length) {
      undoable = {chat: job.place.number, item: job.id, files: [...new Set(files)]};
    }
    const {number} = job.place;
    job = null;
    emit({type: 'done', chat: number});
    changed();
  }

  // Takes the open card or question, if it is still the one that was shown.
  function take(name, id) {
    const open = job?.[name];
    if (!open || open.id !== id) {
      throw new Refusal('That was already answered, or Joebot has moved on.');
    }
    return open;
  }

  function close(name, answer) {
    const {resolve} = job[name];
    job[name] = null;
    resolve(answer);
    changed();
  }

  onServerChange(({name, state, problem}) => {
    if (state === 'failed') {
      emit({type: 'note', text: `MCP server ${name}: ${problem}`});
    }
  });
  onCommandEnd(({id, command, exitCode, told}) => {
    if (!told) {
      const name = visible(command).replace(/\s+/g, ' ').slice(0, 80);
      agent.note(`Command ${id} in the background (${name}) ended with exit code ${exitCode}. check_command shows what it printed.`);
      emit({type: 'note', text: `Command ${id} ended with exit code ${exitCode}: ${name}`});
    }
    changed();
  });

  return {
    view,
    latest: () => latest,

    // Calls listener with every event from now on. Returns how to stop that.
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    chats: () => listSessions(100).map(({folder, ...session}) => ({...session, title: visible(session.title), folder: worksElsewhere({folder}) ? shortPath(folder) : null})),

    chat(number) {
      const session = loadSession(number);
      if (!session) {
        throw new Refusal('There is no such chat.', 404);
      }
      const items = unsaved?.chat === session.number ? [...session.items.filter(({id}) => id !== unsaved.item.id), unsaved.item] : session.items;
      return {
        number: session.number,
        title: visible(session.title),
        here: !worksElsewhere(session),
        folder: session.folder ? shortPath(session.folder) : null,
        items: items.map(({id, input, reply, events = []}) => ({id, input, reply, steps: viewSteps(events)}))
      };
    },

    remove(number) {
      if (job && job.place.number === Number(number)) {
        throw new Refusal('Joebot is working in that chat. Stop it first.');
      }
      if (!deleteSession(number)) {
        throw new Refusal('There is no such chat.', 404);
      }
      undoable = undoable?.chat === Number(number) ? null : undoable;
      emit({type: 'chats'});
      changed();
    },

    send(text, number = null) {
      if (job) {
        throw new Refusal('Joebot is still working on the last message. Wait for it, or stop it first.');
      }
      const session = number === null ? null : loadSession(number);
      if (number !== null && !session) {
        throw new Refusal('There is no such chat.', 404);
      }
      if (session && worksElsewhere(session)) {
        throw new Refusal(`This chat works in ${shortPath(session.folder)}. To carry on there, run: joebot --web --session ${session.number}`);
      }
      const [, command, focus = ''] = text.match(/^(\/[a-z]+)(?:\s+([\s\S]+))?$/i) || [];
      const isReview = command?.toLowerCase() === '/review';
      if (!isReview && COMMANDS.some(([name]) => name === command?.toLowerCase())) {
        throw new Refusal(`${command} works in the terminal. Here, use the buttons, or say in words what you want.`, 400);
      }
      agent.messages = session?.messages || [];
      job = {
        id: randomUUID(),
        place: {number: session?.number, updated: session?.updated, created: session?.created || Date.now()},
        items: session?.items || [],
        meta: session?.meta || {},
        input: text,
        // What a review should look at most, or null when this is not one.
        review: isReview ? focus : null,
        steps: [],
        text: '',
        card: null,
        question: null
      };
      // The page shows chats as they are saved, so nothing starts that cannot be.
      const problem = save();
      if (problem) {
        job = null;
        throw new Refusal(`This chat could not be saved, so your message was not sent: ${problem}`, 507);
      }
      changed();
      work();
    },

    decide(id, decision) {
      const {key, openedAt} = take('card', id);
      if (!decisionsFor(key).includes(decision)) {
        throw new Refusal('That is not one of the choices on this card.', 400);
      }
      if (decision !== 'deny' && Date.now() - openedAt < quietMs) {
        throw new Refusal('This card had only just opened when you pressed. Read it, then press again.');
      }
      close('card', decision);
    },

    answer(id, answer) {
      take('question', id);
      close('question', answer);
    },

    stop() {
      if (job) {
        job.stopped = true;
      }
      agent.abort();
      if (job?.card) {
        close('card', 'deny');
      }
      if (job?.question) {
        close('question', null);
      }
    },

    async undo(force) {
      if (job) {
        throw new Refusal('Joebot is still working. Stop it first.');
      }
      const result = await undoLastChange({force});
      if (result.status !== 'conflict') {
        undoable = null;
      }
      if (result.status === 'undone') {
        const names = result.files.map(file => `${file.path} ${file.removed ? '(new file, removed)' : '(put back)'}`);
        agent.note(`The user undid your last file changes: ${names.join(', ')}. Read a file again before changing it.`);
      }
      changed();
      return result;
    },

    // What runs next to the chat. A server that waits for a yes comes with
    // what the user has to see before giving it.
    beside() {
      const read = readServers();
      return {
        allowed: allowed.size,
        commands: listCommands(),
        servers: listServers().map(({name, from, state, problem, tokens, count}) => {
          const server = read.find(server => server.name === name);
          const mustAsk = server && !server.problem && !isApproved(server) && state !== 'on' && state !== 'starting';
          return {name: visible(name), id: name, from, state, problem: problem && visible(problem), tokens, count, ask: mustAsk ? {...startRequest(server).arguments, fingerprint: server.fingerprint} : null};
        })
      };
    },

    async startServer(name, agreed) {
      try {
        await startServer(name, agreed);
      } catch (error) {
        throw new Refusal(error.message);
      }
    },

    async stopServer(name) {
      try {
        await stopServer(name);
      } catch (error) {
        throw new Refusal(error.message);
      }
    },

    async stopCommand(id) {
      try {
        await checkCommand({id, stop: true});
      } catch (error) {
        throw new Refusal(error.message, 404);
      }
      agent.note(`The user stopped command ${id} in the background.`);
      changed();
    },

    revoke() {
      allowed.clear();
    }
  };
}
