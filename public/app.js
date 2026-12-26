// The page of joebot --web. It shows what the agent in the terminal is doing
// and sends back what you say, press and allow. It decides nothing itself:
// cli/desk.js holds the truth, and this redraws whenever that changes.
import {announce, button, copyButton, el, icon, toast} from './dom.js';
import {markdown} from './markdown.js';
import {answerTurn, liveTurn, userTurn} from './turns.js';

const state = {
  chats: [],
  // The chat on screen: {number, title, here, folder, items}, or null for a
  // new one that has no number yet.
  chat: null,
  // The message being worked on, in this chat or another, and its answer.
  live: null,
  // What an undo would put back: {chat, item, files}.
  undo: null,
  running: 0,
  // True from sending the first message of a new chat until it has a number.
  starting: false,
  model: ''
};

const $ = id => document.getElementById(id);

// ---------- Talking to Joebot ----------

// The key comes in the link, after the #, where it is never sent to anyone.
// This tab keeps it, so the page can be loaded again.
function readKey() {
  const hash = new URLSearchParams(location.hash.slice(1));
  try {
    if (hash.get('key')) {
      sessionStorage.setItem('joebot_key', hash.get('key'));
    }
    return hash.get('key') || sessionStorage.getItem('joebot_key') || '';
  } catch {
    return hash.get('key') || '';
  }
}

let key = '';

async function api(route, body) {
  return request(route, body === undefined ? {} : {method: 'POST', body: JSON.stringify(body)});
}

async function request(route, options) {
  let response;
  try {
    response = await fetch(route, {...options, headers: {'content-type': 'application/json', 'x-joebot-key': key}});
  } catch {
    throw new Error('Joebot is not answering. Check that joebot --web is still running in its terminal.');
  }
  const data = await response.json().catch(() => null);
  if (response.status === 401) {
    lock();
  }
  if (!response.ok || data === null) {
    throw new Error(data?.error || `Joebot answered with status ${response.status}.`);
  }
  return data;
}

function lock() {
  document.body.className = 'locked';
  $('main').className = 'main home';
  $('greeting').textContent = 'Open the link from your terminal.';
  $('homeNote').replaceChildren('This page needs the key in the link that ', el('code', {}, 'joebot --web'), ' printed. The key changes every time it starts.');
}

function showConnection(problem) {
  $('status').hidden = !problem;
  $('status').textContent = problem || '';
}

// Everything that happens arrives here, one line of JSON at a time.
async function listen() {
  let wasOpen = false;
  for (let wait = 500; ; wait = Math.min(wait * 2, 8000)) {
    try {
      const response = await fetch('/api/events', {headers: {'x-joebot-key': key}});
      if (response.status === 401) {
        lock();
        return;
      }
      if (response.ok) {
        wait = 500;
        showConnection('');
        if (wasOpen) {
          catchUp();
        }
        wasOpen = true;
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let rest = '';
        for (let part = await reader.read(); !part.done; part = await reader.read()) {
          const lines = (rest + part.value).split('\n');
          rest = lines.pop();
          lines.filter(Boolean).forEach(line => receive(JSON.parse(line)));
        }
      }
    } catch {
      // The connection broke. A phone does that to a page in the background.
    }
    showConnection('The connection to Joebot was lost. Trying again.');
    await new Promise(resolve => setTimeout(resolve, wait));
  }
}

// What was missed while the connection was gone.
function catchUp() {
  refreshChats().catch(() => {});
  if (state.chat) {
    reloadChat().catch(() => {});
  }
}

function receive(event) {
  if (event.type === 'view') {
    show(event);
  } else if (event.type === 'text' && state.live) {
    state.live.text += event.text;
    drawStream();
  } else if (event.type === 'chats') {
    refreshChats().catch(() => {});
  } else if (event.type === 'note') {
    toast(event.text);
  } else if (event.type === 'done' && event.chat !== state.chat?.number) {
    toast(`Joebot answered in "${titleOf(state.chats.find(chat => chat.number === event.chat))}".`);
  }
}

const isLiveHere = () => Boolean(state.live) && state.live.chat !== null && state.live.chat === state.chat?.number;

function show({live, undo, running}) {
  const before = state.live;
  const wasHere = isLiveHere();
  // A new chat gets its number from its first message. A chat that is open
  // in two windows can get a new one on the way.
  if (live?.chat && live.chat !== state.chat?.number && (state.starting || (before?.id === live.id && before.chat === state.chat?.number))) {
    state.starting = false;
    state.chat = {here: true, items: [], title: live.input, ...state.chat, number: live.chat};
    rememberPlace();
  }
  const asked = live?.card?.id || live?.question?.id;
  const isAsking = asked && asked !== (before?.card?.id || before?.question?.id);
  const undoBefore = state.undo;
  Object.assign(state, {live, undo, running});
  drawBeside();
  if (isLiveHere() && (!wasHere || live.id !== before.id)) {
    drawChat();
    toBottom();
  } else if (isLiveHere()) {
    // Drawing again would take the focus from a card, so only for a reason.
    if (JSON.stringify(live) !== JSON.stringify(before)) {
      drawLive();
      keepUp(isAsking);
    }
  } else if (wasHere) {
    finish().catch(error => toast(error.message));
  } else if (undo?.item !== undoBefore?.item) {
    drawChat();
  }
  if (isAsking) {
    const what = live.card?.title || live.question.question;
    announce(`Joebot asks: ${what}`);
    if (!isLiveHere()) {
      toast(`Joebot asks in another chat: ${what}`);
    }
  }
  refreshComposer();
  drawTitle();
}

// Fetches the open chat again. Returns whether it is still the open one.
async function reloadChat() {
  const {number} = state.chat;
  const chat = await api(`/api/chats/${number}`);
  if (state.chat?.number !== number) {
    return false;
  }
  state.chat = chat;
  drawChat();
  return true;
}

// The message being worked on is done. Its turn stays as it is until the
// saved one, with the whole reply, can take its place.
async function finish() {
  if (await reloadChat()) {
    toLastQuestion();
    announce(`Joebot replied: ${state.chat.items.at(-1)?.reply || ''}`);
  }
}

// ---------- Drawing the chat ----------

const titleOf = chat => String(chat?.title || '').replace(/`{2,}.*$/, '').trim() || 'New chat';

function undoButton({files}) {
  const what = files.length === 1 ? `the change to ${files[0].split(/[\\/]/).at(-1)}` : `the changes to ${files.length} files`;
  return button([icon('M9 7L4 12l5 5M4 12h11a5 5 0 0 1 0 10h-3'), el('span', {}, `Undo ${what}`)], {class: 'copy'}, () => undo());
}

function actionsFor(item, isLast) {
  const actions = [];
  if (state.undo?.item === item.id) {
    actions.push(undoButton(state.undo));
  }
  if (isLast && state.chat.here && !state.live) {
    if (/^Could not finish: /.test(item.reply)) {
      actions.push(button('Try again', {class: 'copy'}, () => send(item.input)));
    } else if (/Say continue\b/.test(item.reply)) {
      actions.push(button('Continue', {class: 'copy'}, () => send('continue')));
    }
  }
  return actions;
}

function drawChat() {
  const items = state.chat?.items || [];
  // While a message is worked on, the saved chat already holds its beginning.
  const shown = items.filter(item => !(isLiveHere() && item.id === state.live.id));
  const nodes = shown.flatMap((item, i) => [userTurn(item.input), answerTurn(item, actionsFor(item, i === shown.length - 1))]);
  $('messages').replaceChildren(...nodes, el('div', {id: 'live'}));
  drawLive();
  $('main').className = nodes.length || isLiveHere() ? 'main' : 'main home';
  $('elsewhere').hidden = !state.chat || state.chat.here;
  if (state.chat && !state.chat.here) {
    $('elsewhereText').textContent = `This chat works in ${state.chat.folder}. To carry on there, run:`;
    $('elsewhereCommand').replaceChildren(el('code', {}, `joebot --web --session ${state.chat.number}`), copyButton(`joebot --web --session ${state.chat.number}`));
  }
  $('composer').hidden = Boolean(state.chat) && !state.chat.here;
  $('composerHint').replaceChildren(...(state.chat ? [`Chat ${state.chat.number}. In a terminal: `, el('code', {}, `joebot --session ${state.chat.number}`)] : ['Joebot can make mistakes, so check what matters.']));
  drawTitle();
  resize();
}

function drawLive() {
  const place = $('live');
  if (!place) {
    return;
  }
  place.replaceChildren(
    ...(isLiveHere()
      ? [
          userTurn(state.live.input),
          liveTurn(state.live, {
            onDecide: decision => act('/api/decision', {id: state.live.card.id, decision}),
            onAnswer: answer => act('/api/answer', {id: state.live.question.id, answer})
          })
        ]
      : [])
  );
  markLongCard();
}

// A long command could end in something you did not see, so the card says when
// it holds more than it shows.
function markLongCard() {
  const note = document.querySelector('.card .more');
  const box = note?.previousElementSibling;
  if (box) {
    note.hidden = box.scrollHeight <= box.clientHeight + 1;
  }
}

// Words come in quickly, so they are drawn once for each frame at most.
let drawing = false;

function drawStream() {
  if (drawing || !isLiveHere()) {
    return;
  }
  drawing = true;
  requestAnimationFrame(() => {
    drawing = false;
    const place = document.querySelector('#live .stream');
    if (place && state.live) {
      const follow = isAtBottom();
      place.replaceChildren(...markdown(state.live.text));
      if (follow) {
        toBottom();
      }
    }
  });
}

function drawTitle() {
  const title = titleOf(state.chat);
  $('chatTitle').textContent = title;
  $('chatNumber').textContent = state.chat ? `Chat ${state.chat.number}` : '';
  const asking = state.live?.card || state.live?.question;
  document.title = asking ? 'Joebot needs your answer' : state.chat ? `${title} | Joebot` : 'Joebot';
}

const isAtBottom = () => $('scroller').scrollHeight - $('scroller').scrollTop - $('scroller').clientHeight < 120;

function toBottom() {
  $('scroller').scrollTop = $('scroller').scrollHeight;
}

// Follows the work, unless you have scrolled up to read. A card that needs an
// answer always comes into view.
function keepUp(isAsking) {
  if (isAsking) {
    document.querySelector('#live .card')?.scrollIntoView({block: 'nearest'});
  } else if (isAtBottom()) {
    toBottom();
  }
}

// A long reply is read from its start, so bring the question to the top
// instead of jumping to the end.
function toLastQuestion() {
  const last = [...$('messages').querySelectorAll('.turn.user')].at(-1);
  if (last) {
    $('scroller').scrollTop += last.getBoundingClientRect().top - $('scroller').getBoundingClientRect().top - 16;
  }
}

// ---------- The message box ----------

function refreshComposer() {
  const input = $('messageInput');
  const words = Boolean(input.value.trim());
  const asking = isLiveHere() && state.live.question;
  const stops = Boolean(state.live) && !(asking && words);
  const send = $('sendButton');
  send.classList.toggle('stop', stops);
  send.disabled = !stops && !words;
  send.setAttribute('aria-label', stops ? 'Stop' : asking ? 'Send answer' : 'Send message');
  input.placeholder = asking
    ? 'Type your own answer'
    : state.live
      ? isLiveHere()
        ? 'Working. You can type ahead'
        : 'Working in another chat'
      : state.chat
        ? 'Reply to Joebot'
        : 'What should Joebot do in this project?';
}

function resize() {
  const input = $('messageInput');
  // First, because the hint in an empty box counts for its height too.
  refreshComposer();
  input.style.height = 'auto';
  input.style.height = `${input.scrollHeight}px`;
}

function fill(text) {
  const input = $('messageInput');
  input.value = text;
  resize();
  input.focus();
  input.setSelectionRange(text.length, text.length);
}

// Focusing the box on a phone opens the keyboard over the page.
function focusInput() {
  if (matchMedia('(hover: hover)').matches) {
    $('messageInput').focus();
  }
}

// Something pressed on the page. What it leads to comes back as a new view.
async function act(route, body = {}) {
  try {
    return await api(route, body);
  } catch (error) {
    toast(error.message);
    drawLive();
    keepUp(true);
    return null;
  }
}

async function send(text) {
  const message = text.trim();
  if (!message) {
    return;
  }
  if (isLiveHere() && state.live.question) {
    await act('/api/answer', {id: state.live.question.id, answer: message});
    return;
  }
  if (state.live) {
    return;
  }
  state.starting = !state.chat;
  const sent = await act('/api/messages', {message, chat: state.chat?.number ?? null});
  if (!sent) {
    state.starting = false;
    fill(message);
  }
}

async function undo(force = false) {
  const result = await act('/api/undo', {force});
  if (result?.status === 'conflict') {
    const yes = await confirmAction('Put the old version back anyway?', `This changed again since Joebot worked on it: ${result.files.join(', ')}. Undoing would lose those later changes.`, 'Put it back');
    if (yes) {
      await undo(true);
    }
  } else if (result) {
    toast(result.status === 'nothing' ? 'There is nothing to undo any more.' : `Undone: ${result.files.map(file => file.path).join(', ')}.`);
  }
}

// ---------- The list of chats ----------

function groupOf(value) {
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const days = Math.ceil((midnight - value) / 86400000);
  return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : days <= 7 ? 'Last 7 days' : 'Older';
}

function drawChats() {
  if (!state.chats.length) {
    $('chatList').replaceChildren(el('p', {class: 'history-empty'}, 'Your chats will appear here, the ones from the terminal too.'));
    return;
  }
  const groups = new Map();
  for (const chat of state.chats) {
    const name = groupOf(chat.updated);
    groups.set(name, [...(groups.get(name) || []), chat]);
  }
  $('chatList').replaceChildren(...[...groups].flatMap(([name, chats]) => [el('h2', {}, name), el('ul', {}, ...chats.map(chatItem))]));
}

function chatItem(chat) {
  const current = chat.number === state.chat?.number;
  const title = titleOf(chat);
  const about = chat.folder ? `${chat.number} in ${chat.folder}` : String(chat.number);
  const open = button([el('span', {class: 'chat-title'}, title), el('span', {class: 'chat-number'}, about)], {class: 'chat-open', title}, () => {
    closeSidebar();
    openChat(chat.number);
  });
  if (current) {
    open.setAttribute('aria-current', 'page');
  }
  const remove = button(icon('M7 7l10 10M17 7L7 17'), {class: 'chat-delete', 'aria-label': `Delete chat: ${title}`}, () => deleteChat(chat));
  return el('li', {class: current ? 'chat-item current' : 'chat-item'}, open, remove);
}

async function refreshChats() {
  state.chats = await api('/api/chats');
  drawChats();
}

// The address names the chat, so loading the page again opens it.
function rememberPlace() {
  history.replaceState(null, '', state.chat ? `#chat=${state.chat.number}` : location.pathname);
}

// The chat is saved with its first message, so opening and leaving this
// screen does not pile up empty ones.
function startChat() {
  state.chat = null;
  state.starting = false;
  rememberPlace();
  closeSidebar();
  drawChats();
  drawChat();
  $('scroller').scrollTop = 0;
  focusInput();
}

async function openChat(number) {
  try {
    state.chat = await api(`/api/chats/${encodeURIComponent(number)}`);
    state.starting = false;
    rememberPlace();
    drawChats();
    drawChat();
    toBottom();
  } catch (error) {
    toast(`Could not open that chat. ${error.message}`);
    startChat();
  }
}

async function deleteChat(chat) {
  const yes = await confirmAction('Delete this chat?', `"${titleOf(chat)}" will be removed from this machine, for the terminal too. This cannot be undone.`, 'Delete chat');
  if (!yes) {
    return;
  }
  try {
    await request(`/api/chats/${chat.number}`, {method: 'DELETE'});
    if (state.chat?.number === chat.number) {
      startChat();
    }
  } catch (error) {
    toast(`Could not delete that chat. ${error.message}`);
  }
}

// ---------- Dialogs ----------

function confirmAction(title, text, action) {
  const dialog = $('confirmDialog');
  $('confirmTitle').textContent = title;
  $('confirmText').textContent = text;
  $('confirmYes').textContent = action;
  dialog.returnValue = 'no';
  dialog.showModal();
  return new Promise(resolve => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'yes'), {once: true}));
}

async function loadMemory() {
  const {lists} = await api('/api/memory');
  const forget = async (scope, fact) => {
    if (await act('/api/memory/forget', {scope, fact})) {
      await loadMemory();
      $('closeMemory').focus();
    }
  };
  $('memoryLists').replaceChildren(
    ...lists.flatMap(({scope, title, facts}) => [
      el('h3', {}, title),
      facts.length
        ? el('ul', {class: 'rows'}, ...facts.map(fact => el('li', {}, el('span', {}, fact), button('Forget', {'aria-label': `Forget: ${fact}`, class: 'red'}, () => forget(scope, fact)))))
        : el('p', {class: 'dialog-text'}, 'Nothing yet. Tell Joebot to remember something, and it asks before it does.')
    ])
  );
}

const SERVER_STATES = {starting: 'Starting', waiting: 'Not started: this folder asks for it', off: 'Off'};
const tokens = count => (count >= 1000 ? `${(count / 1000).toFixed(1)}k` : count);

function serverRow({id, name, state: standing, problem, count, tokens: cost, ask}) {
  const about = standing === 'on' ? `On, ${count} ${count === 1 ? 'tool' : 'tools'}, about ${tokens(cost)} tokens a message` : standing === 'failed' ? `Did not start. ${problem}` : SERVER_STATES[standing];
  const start = async (label, event, body) => {
    event.currentTarget.disabled = true;
    event.currentTarget.textContent = label;
    await act(`/api/servers/${encodeURIComponent(id)}/start`, body);
    await loadBeside();
    await loadState();
  };
  const stop = async () => {
    await act(`/api/servers/${encodeURIComponent(id)}/stop`);
    await loadBeside();
  };
  const row = el('li', {class: 'server'}, el('span', {}, el('strong', {}, name), el('small', {}, about)));
  if (ask) {
    row.append(
      el('div', {class: 'ask'}, el('p', {}, `${ask.file} wants to run this with your permissions:`), el('pre', {tabindex: '0'}, el('code', {}, ask.lines.join('\n'))),
        el('div', {class: 'answers'},
          button('Start it this time', {class: 'plain'}, event => start('Starting', event, {fingerprint: ask.fingerprint})),
          button('Start it whenever I work here', {class: 'plain'}, event => start('Starting', event, {fingerprint: ask.fingerprint, always: true}))))
    );
  } else {
    row.append(standing === 'on' ? button('Turn off', {class: 'red'}, stop) : standing === 'starting' ? '' : button(standing === 'failed' ? 'Try again' : 'Start', {class: 'blue'}, event => start('Starting', event, {})));
  }
  return row;
}

async function loadBeside() {
  const {commands, servers, allowed} = await api('/api/beside');
  const stop = async id => {
    await act(`/api/commands/${id}/stop`);
    await loadBeside();
  };
  $('besideLists').replaceChildren(
    el('h3', {}, 'Commands in the background'),
    commands.length
      ? el('ul', {class: 'rows'}, ...commands.map(({id, command, seconds, running}) => el('li', {}, el('span', {}, el('code', {}, command), el('small', {}, running ? `Running for ${seconds} seconds` : 'Ended')), running ? button('Stop', {class: 'red', 'aria-label': `Stop: ${command}`}, () => stop(id)) : '')))
      : el('p', {class: 'dialog-text'}, 'None. A server or a long test run shows up here.'),
    el('h3', {}, 'MCP servers'),
    servers.length ? el('ul', {class: 'rows'}, ...servers.map(serverRow)) : el('p', {class: 'dialog-text'}, 'None. List them in .mcp.json in this project, or in ~/.joebot/mcp.json for every project.'),
    el('h3', {}, 'Allowed without asking'),
    el('p', {class: 'dialog-text'}, allowed ? `You said yes for the session to ${allowed} ${allowed === 1 ? 'thing' : 'things'}. ` : 'Nothing. Joebot asks each time.',
      allowed ? button('Ask me again', {class: 'link'}, async () => (await act('/api/revoke'), loadBeside())) : '')
  );
}

const openBeside = () => openDialog('besideDialog', loadBeside);

function drawBeside() {
  $('besideCount').textContent = state.running || '';
  $('besideButton').title = state.running ? `${state.running} ${state.running === 1 ? 'command' : 'commands'} running` : '';
}

async function openDialog(id, load) {
  try {
    await load();
    $(id).showModal();
  } catch (error) {
    toast(error.message);
  }
}

// ---------- Sidebar, theme and greeting ----------

function openSidebar() {
  $('sidebar').classList.add('open');
  $('backdrop').classList.add('open');
  $('main').inert = true;
  $('openSidebar').setAttribute('aria-expanded', 'true');
  $('closeSidebar').focus();
}

function closeSidebar() {
  if (!$('sidebar').classList.contains('open')) {
    return;
  }
  $('sidebar').classList.remove('open');
  $('backdrop').classList.remove('open');
  $('main').inert = false;
  $('openSidebar').setAttribute('aria-expanded', 'false');
  $('openSidebar').focus();
}

function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  $('themeLabel').textContent = theme === 'light' ? 'Dark theme' : 'Light theme';
  document.querySelector('meta[name="theme-color"]').content = theme === 'light' ? '#f3f7fd' : '#101a2e';
}

function savedTheme() {
  try {
    return localStorage.getItem('joebot_theme') === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

// Anchored, so "My sister's name is Ada" does not greet the wrong person.
const NAMED = /^(?:(?:my|their|his|her|(?:the )?user['\u2019]s) (?:first |full )?name is|(?:please )?call me|call the user|(?:the )?user (?:is called|is named|goes by)) (\p{Lu}[\p{L}'\u2019-]{1,20})/iu;

// Joebot greets people by name once it has been told to remember it.
export function nameIn(memories) {
  for (const memory of memories) {
    const name = memory.match(NAMED)?.[1];
    if (name) {
      return name;
    }
  }
  return '';
}

async function greet() {
  const hour = new Date().getHours();
  const time = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const {lists} = await api('/api/memory');
  const name = nameIn(lists.find(list => list.scope === 'everywhere')?.facts || []);
  $('greeting').replaceChildren(name ? `${time}, ${name}.` : `${time}.`, el('br'), 'What are we solving?');
}

async function loadState() {
  const {folder, problem, waiting, model} = await api('/api/state');
  $('modelName').textContent = String(model || '').split('/').at(-1);
  $('modelName').title = model || '';
  $('homeNote').replaceChildren(...(problem ? [problem] : ['Working in ', el('code', {}, folder), '. Joebot asks before it changes a file or runs a command.']));
  if (waiting.length) {
    const what = waiting.length === 1 ? 'an MCP server that has' : 'MCP servers that have';
    $('homeNote').append(` This project also lists ${what} not been started: ${waiting.join(', ')}. `, button('Look at it', {class: 'link'}, openBeside));
  }
}

// ---------- Start ----------

function wire() {
  $('composer').addEventListener('submit', event => {
    event.preventDefault();
    const text = $('messageInput').value;
    if ($('sendButton').classList.contains('stop')) {
      act('/api/stop');
      return;
    }
    if (text.trim()) {
      $('messageInput').value = '';
      resize();
      send(text);
    }
  });
  $('messageInput').addEventListener('input', resize);
  $('messageInput').addEventListener('keydown', event => {
    // isComposing: Enter is choosing a word in an input method, not sending.
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      // Enter never stops Joebot. That takes a press on the button.
      if (!$('sendButton').classList.contains('stop')) {
        $('composer').requestSubmit();
      }
    }
  });
  for (const starter of $('starters').querySelectorAll('button')) {
    starter.addEventListener('click', () => fill(starter.dataset.start));
  }

  window.addEventListener('resize', markLongCard);
  $('newChat').addEventListener('click', startChat);
  $('newChatTop').addEventListener('click', startChat);
  $('openSidebar').addEventListener('click', openSidebar);
  $('closeSidebar').addEventListener('click', closeSidebar);
  $('backdrop').addEventListener('click', closeSidebar);
  document.addEventListener('keydown', event => {
    // Open dialogs close themselves on Escape; do not close both at once.
    if (event.key === 'Escape' && !document.querySelector('dialog[open]')) {
      closeSidebar();
    }
  });

  $('themeButton').addEventListener('click', () => {
    const theme = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light';
    setTheme(theme);
    try {
      localStorage.setItem('joebot_theme', theme);
    } catch {
      // Storage is off, so the choice lasts until the page is closed.
    }
  });
  $('memoryButton').addEventListener('click', () => openDialog('memoryDialog', loadMemory));
  $('besideButton').addEventListener('click', openBeside);
  $('closeMemory').addEventListener('click', () => $('memoryDialog').close());
  $('closeBeside').addEventListener('click', () => $('besideDialog').close());
  for (const dialog of document.querySelectorAll('dialog')) {
    dialog.addEventListener('click', event => {
      const box = dialog.getBoundingClientRect();
      const inside = event.clientX >= box.left && event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
      // Keyboard clicks report 0,0, so only a click on the backdrop itself counts.
      if (event.target === dialog && !inside) {
        dialog.close('no');
      }
    });
  }
}

async function start() {
  setTheme(savedTheme());
  wire();
  key = readKey();
  const wanted = new URLSearchParams(location.hash.slice(1)).get('chat');
  // The key goes from the address bar, so it is not copied by accident.
  history.replaceState(null, '', wanted ? `#chat=${wanted}` : location.pathname);
  if (!key) {
    lock();
    return;
  }
  drawChat();
  listen();
  try {
    await loadState();
    await refreshChats();
    if (wanted) {
      await openChat(wanted);
    } else {
      focusInput();
    }
    await greet();
  } catch (error) {
    showConnection(error.message);
  }
}

// Tests load this file without a page to check its smaller parts.
if (typeof document !== 'undefined' && document.getElementById('composer')) {
  start();
}
