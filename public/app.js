// The local chat page. Everything shown is built from DOM nodes and text, so
// a message, title or memory can never become live markup. The page sends
// plain messages only: it has no tools and no way to approve one.

// ---------- Markdown ----------

const INLINE = /(`+)([\s\S]+?)\1(?!`)|\*\*([\s\S]+?)\*\*|\*([^\s*](?:[^*\n]*[^\s*])?)\*|\[([^\]\n]+)\]\(([^\s)]+)\)|(https?:\/\/[^\s<>"'`]+)/g;

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (name === 'class') {
      node.className = value;
    } else {
      node.setAttribute(name, value);
    }
  }
  node.append(...children);
  return node;
}

// Only web links become links. Anything else, such as javascript: or data:,
// stays as the text the model wrote.
function safeUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : null;
  } catch {
    return null;
  }
}

function link(label, href) {
  return el('a', {href, target: '_blank', rel: 'noopener noreferrer'}, ...label);
}

function inline(text) {
  const out = [];
  let from = 0;
  for (const match of text.matchAll(INLINE)) {
    const [whole, , code, bold, italic, label, target, bare] = match;
    let node = null;
    let used = whole.length;
    if (code !== undefined) {
      node = el('code', {}, code);
    } else if (bold !== undefined) {
      node = el('strong', {}, ...inline(bold));
    } else if (italic !== undefined) {
      node = el('em', {}, ...inline(italic));
    } else if (label !== undefined) {
      const href = safeUrl(target);
      node = href ? link([label], href) : null;
    } else {
      // Punctuation after a bare address belongs to the sentence.
      const address = bare.replace(/[.,;:!?)\]]+$/, '');
      const href = safeUrl(address);
      node = href ? link([address], href) : null;
      used = address.length;
    }
    if (!node) {
      continue;
    }
    out.push(text.slice(from, match.index), node);
    from = match.index + used;
  }
  out.push(text.slice(from));
  return out.filter(part => part !== '');
}

function lines(rows) {
  return rows.flatMap((row, i) => (i ? [el('br'), ...inline(row)] : inline(row)));
}

function copyButton(text) {
  const label = el('span', {}, 'Copy');
  const button = el('button', {type: 'button', class: 'copy'}, icon('M9 9h11v11H9zM5 15H4V4h11v1'), label);
  button.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(text);
      label.textContent = 'Copied';
      announce('Copied.');
    } catch {
      label.textContent = 'Failed';
      toast('The browser blocked copying. Select the text and copy it by hand.');
    }
    setTimeout(() => {
      label.textContent = 'Copy';
    }, 2000);
  });
  return button;
}

const NAMES = {
  js: 'JavaScript', javascript: 'JavaScript', jsx: 'JSX', ts: 'TypeScript', typescript: 'TypeScript', tsx: 'TSX', py: 'Python', python: 'Python',
  sh: 'Shell', bash: 'Shell', shell: 'Shell', zsh: 'Shell', html: 'HTML', css: 'CSS', json: 'JSON', sql: 'SQL', kt: 'Kotlin', kotlin: 'Kotlin'
};
const HASH_COMMENTS = new Set(['Python', 'Shell']);
const KEYWORDS = new Set(
  ('and as async await break case catch class const continue def default delete do elif else except export extends false finally for from fun function if import in is let ' +
    'new none not null or pass raise return select static switch this throw true try typeof undefined val var where while with yield').split(' ')
);

// Light colouring that works across languages: comments, text, numbers and
// common keywords. Anything it does not know stays plain.
function coloured(name, text) {
  const comment = HASH_COMMENTS.has(name) ? '#.*' : '\\/\\/.*|\\/\\*[^]*?\\*\\/';
  const tokens = new RegExp(`(${comment})|("(?:[^"\\\\\\n]|\\\\.)*"|'(?:[^'\\\\\\n]|\\\\.)*')|\\b(\\d[\\d.]*)\\b|([A-Za-z_]\\w*)`, 'g');
  const out = [];
  let from = 0;
  for (const match of text.matchAll(tokens)) {
    const kind = match[1] ? 'comment' : match[2] ? 'string' : match[3] ? 'number' : KEYWORDS.has(match[4].toLowerCase()) ? 'keyword' : null;
    if (kind) {
      out.push(text.slice(from, match.index), el('span', {class: kind}, match[0]));
      from = match.index + match[0].length;
    }
  }
  out.push(text.slice(from));
  return out.filter(part => part !== '');
}

function codeBlock(language, text) {
  const name = NAMES[String(language).toLowerCase()] || language || 'Code';
  return el(
    'div',
    {class: 'code'},
    el('div', {class: 'code-head'}, el('span', {}, name), copyButton(text)),
    el('pre', {tabindex: '0'}, el('code', {}, ...(name === 'Code' ? [text] : coloured(name, text))))
  );
}

const FENCE = /^\s*(`{3,}|~{3,})\s*([\w+#.-]*)/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const QUOTE = /^\s*>\s?(.*)$/;
const RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const DIVIDER = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

// Items indented further than the first one belong to a nested list.
function list(items) {
  const depth = items[0].indent;
  const ordered = /\d/.test(items[0].marker);
  const node = el(ordered ? 'ol' : 'ul');
  if (ordered && parseInt(items[0].marker, 10) !== 1) {
    node.setAttribute('start', parseInt(items[0].marker, 10));
  }
  for (let i = 0; i < items.length; i++) {
    const nested = [];
    const item = el('li', {}, ...lines(items[i].rows));
    while (items[i + 1] && items[i + 1].indent > depth + 1) {
      nested.push(items[++i]);
    }
    if (nested.length) {
      item.append(list(nested));
    }
    node.append(item);
  }
  return node;
}

function cells(row) {
  return row.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim());
}

function table(rows) {
  const [head, , ...body] = rows;
  return el(
    'div',
    {class: 'table', tabindex: '0'},
    el(
      'table',
      {},
      el('thead', {}, el('tr', {}, ...cells(head).map(cell => el('th', {scope: 'col'}, ...inline(cell))))),
      el('tbody', {}, ...body.map(row => el('tr', {}, ...cells(row).map(cell => el('td', {}, ...inline(cell))))))
    )
  );
}

function startsBlock(row, next) {
  return (
    FENCE.test(row) || HEADING.test(row) || ITEM.test(row) || QUOTE.test(row) || RULE.test(row) ||
    (row.includes('|') && DIVIDER.test(next || '') && (next || '').includes('|'))
  );
}

// Turns a reply into a list of nodes, one per block.
function markdown(source) {
  const rows = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;

  while (i < rows.length) {
    const row = rows[i];
    const fence = row.match(FENCE);
    if (fence) {
      const code = [];
      i++;
      while (i < rows.length && !(rows[i].trim().startsWith(fence[1]) && !rows[i].trim().replace(/[`~]/g, ''))) {
        code.push(rows[i++]);
      }
      i++;
      out.push(codeBlock(fence[2], code.join('\n')));
      continue;
    }
    if (!row.trim() || RULE.test(row)) {
      i++;
      continue;
    }
    const heading = row.match(HEADING);
    if (heading) {
      out.push(el(heading[1].length < 3 ? 'h3' : 'h4', {}, ...inline(heading[2])));
      i++;
      continue;
    }
    if (row.includes('|') && rows[i + 1]?.includes('|') && DIVIDER.test(rows[i + 1])) {
      const taken = [];
      while (i < rows.length && rows[i].includes('|')) {
        taken.push(rows[i++]);
      }
      out.push(table(taken));
      continue;
    }
    if (QUOTE.test(row)) {
      const taken = [];
      while (i < rows.length && QUOTE.test(rows[i])) {
        taken.push(rows[i++].match(QUOTE)[1]);
      }
      out.push(el('blockquote', {}, ...lines(taken)));
      continue;
    }
    if (ITEM.test(row)) {
      const items = [];
      while (i < rows.length) {
        const match = rows[i].match(ITEM);
        if (match && !RULE.test(rows[i])) {
          const indent = match[1].replace(/\t/g, '    ').length;
          // A switch between bullets and numbers at the top level starts a new list.
          if (items.length && indent <= items[0].indent + 1 && /\d/.test(match[2]) !== /\d/.test(items[0].marker)) {
            break;
          }
          items.push({indent, marker: match[2], rows: [match[3]]});
          i++;
        } else if (!rows[i].trim() && ITEM.test(rows[i + 1] || '')) {
          i++;
        } else if (rows[i].trim() && /^\s{2,}/.test(rows[i]) && !FENCE.test(rows[i])) {
          items.at(-1).rows.push(rows[i++].trim());
        } else {
          break;
        }
      }
      out.push(list(items));
      continue;
    }
    const taken = [rows[i++]];
    while (i < rows.length && rows[i].trim() && !startsBlock(rows[i], rows[i + 1])) {
      taken.push(rows[i++]);
    }
    out.push(el('p', {}, ...lines(taken)));
  }
  return out;
}

// ---------- State ----------

const state = {
  chats: [],
  chat: null,
  // One request at a time: {chatId, text, started} while waiting.
  pending: null,
  // The last message that got no answer: {chatId, text, reason}.
  failed: null
};

const $ = id => document.getElementById(id);

async function api(url, options = {}) {
  let response;
  try {
    response = await fetch(url, {...options, headers: {'Content-Type': 'application/json'}});
  } catch {
    throw new Error('The Joebot server is not answering. Check that npm start is still running in its terminal.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    throw new Error(data?.error || `The Joebot server answered with status ${response.status}.`);
  }
  return data;
}

function announce(text) {
  $('announcer').textContent = text;
}

function toast(text) {
  const node = el('div', {class: 'toast'}, text);
  $('toasts').append(node);
  setTimeout(() => node.remove(), 6000);
}

// The server titles a chat with its first words, which can run into a code fence.
function titleOf(chat) {
  return String(chat?.title || '').replace(/`{2,}.*$/, '').trim() || 'New chat';
}

function groupOf(value) {
  const midnight = new Date();
  midnight.setHours(0, 0, 0, 0);
  const days = Math.ceil((midnight - new Date(value)) / 86400000);
  if (Number.isNaN(days)) {
    return 'Older';
  }
  return days <= 0 ? 'Today' : days === 1 ? 'Yesterday' : days <= 7 ? 'Last 7 days' : 'Older';
}

// ---------- Drawing ----------

function drawChats() {
  // Chats with no messages are leftovers of a first message that never got an answer.
  const chats = state.chats.filter(chat => (chat.messageCount ?? chat.messages?.length) > 0 || chat.id === state.chat?.id);
  if (!chats.length) {
    $('chatList').replaceChildren(el('p', {class: 'history-empty'}, 'Your chats will appear here.'));
    return;
  }
  const groups = new Map();
  for (const chat of chats) {
    const name = groupOf(chat.updatedAt);
    groups.set(name, [...(groups.get(name) || []), chat]);
  }
  $('chatList').replaceChildren(
    ...[...groups].flatMap(([name, items]) => [el('h2', {}, name), el('ul', {}, ...items.map(chatItem))])
  );
}

function chatItem(chat) {
  const current = chat.id === state.chat?.id;
  const title = titleOf(chat);
  const open = el('button', {type: 'button', class: 'chat-open', title}, title);
  if (current) {
    open.setAttribute('aria-current', 'page');
  }
  open.addEventListener('click', () => {
    closeSidebar();
    openChat(chat.id);
  });
  const remove = el('button', {type: 'button', class: 'chat-delete', 'aria-label': `Delete chat: ${title}`}, icon('M7 7l10 10M17 7L7 17'));
  remove.addEventListener('click', () => deleteChat(chat));
  return el('li', {class: current ? 'chat-item current' : 'chat-item'}, open, remove);
}

function icon(path) {
  const space = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(space, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const line = document.createElementNS(space, 'path');
  line.setAttribute('d', path);
  svg.append(line);
  return svg;
}

// What the person typed is shown as typed. Only fenced code is set apart.
function said(text) {
  return String(text)
    .split(/^(```[^\n`]*\n[\s\S]*?\n```[ \t]*)$/m)
    .filter(part => part.trim())
    .map(part => {
      const fence = part.match(/^```\s*([\w+#.-]*)[^\n]*\n([\s\S]*?)\n```\s*$/);
      return fence ? codeBlock(fence[1], fence[2]) : el('div', {class: 'said'}, part.trim());
    });
}

function turn(kind, speaker, ...body) {
  return el('div', {class: `turn ${kind}`}, el('span', {class: 'sr'}, `${speaker}: `), ...body);
}

function answer(text) {
  return turn('assistant', 'Joebot', ...markdown(text), el('div', {class: 'actions'}, copyButton(text)));
}

function workingTurn() {
  return turn('working', 'Joebot', el('span', {class: 'dots', 'aria-hidden': 'true'}, el('i'), el('i'), el('i')), el('span', {}, 'Thinking'));
}

function failedTurn(failed) {
  const again = el('button', {type: 'button', class: 'retry'}, 'Try again');
  again.addEventListener('click', () => send(failed.text));
  return turn('failed', 'Joebot', el('p', {class: 'reason'}, failed.reason), again);
}

function drawChat() {
  const id = state.chat?.id;
  const nodes = (state.chat?.messages || []).map(message =>
    message.role === 'user' ? turn('user', 'You', ...said(message.content)) : answer(message.content)
  );
  if (id && state.pending?.chatId === id) {
    nodes.push(turn('user', 'You', ...said(state.pending.text)), workingTurn());
  } else if (id && state.failed?.chatId === id) {
    nodes.push(turn('user', 'You', ...said(state.failed.text)), failedTurn(state.failed));
  }
  $('messages').replaceChildren(...nodes);
  $('main').classList.toggle('home', !nodes.length);
  $('messageInput').placeholder = nodes.length ? 'Reply to Joebot' : 'Ask anything, or paste an error';
  resize();
  const title = titleOf(state.chat);
  $('chatTitle').textContent = title;
  document.title = state.chat ? `${title} | Joebot` : 'Joebot';
  refreshSend();
}

function toBottom() {
  $('scroller').scrollTop = $('scroller').scrollHeight;
}

// A long reply is read from its start, so bring the question to the top
// instead of jumping to the end.
function toLastQuestion() {
  const last = [...$('messages').querySelectorAll('.turn.user')].at(-1);
  if (last) {
    $('scroller').scrollTop += last.getBoundingClientRect().top - $('scroller').getBoundingClientRect().top - 16;
  }
}

function refreshSend() {
  $('sendButton').disabled = Boolean(state.pending) || !$('messageInput').value.trim();
}

function resize() {
  const input = $('messageInput');
  input.style.height = 'auto';
  input.style.height = `${input.scrollHeight}px`;
  refreshSend();
}

// Focusing the box on a phone opens the keyboard over the page.
function focusInput() {
  if (matchMedia('(hover: hover)').matches) {
    $('messageInput').focus();
  }
}

// ---------- Chats ----------

async function refreshChats() {
  state.chats = await api('/api/chats');
  drawChats();
}

function startChat() {
  // The chat is created on the server with its first message, so opening
  // and leaving this screen does not pile up empty chats.
  state.chat = null;
  closeSidebar();
  drawChats();
  drawChat();
  $('scroller').scrollTop = 0;
  focusInput();
}

async function openChat(id) {
  try {
    state.chat = await api(`/api/chats/${encodeURIComponent(id)}`);
    drawChats();
    drawChat();
    toBottom();
  } catch (error) {
    toast(`Could not open that chat. ${error.message}`);
    refreshChats().catch(() => {});
  }
}

async function deleteChat(chat) {
  const yes = await confirmAction('Delete this chat?', `"${titleOf(chat)}" will be removed from this machine. This cannot be undone.`, 'Delete chat');
  if (!yes) {
    return;
  }
  try {
    await api(`/api/chats/${encodeURIComponent(chat.id)}`, {method: 'DELETE'});
    if (state.chat?.id === chat.id) {
      state.chat = null;
      drawChat();
    }
    await refreshChats();
  } catch (error) {
    toast(`Could not delete that chat. ${error.message}`);
  }
}

async function send(text) {
  const message = text.trim();
  if (!message || state.pending) {
    return;
  }
  state.failed = null;
  state.pending = {chatId: state.chat?.id, text: message};
  refreshSend();
  try {
    if (!state.chat) {
      state.chat = await api('/api/chats', {method: 'POST', body: JSON.stringify({message})});
      state.pending.chatId = state.chat.id;
      state.chats.unshift(state.chat);
      drawChats();
    }
  } catch (error) {
    state.pending = null;
    toast(`Could not start a chat. ${error.message}`);
    $('messageInput').value = message;
    resize();
    return;
  }

  const id = state.pending.chatId;
  drawChat();
  toBottom();
  announce('Message sent. Joebot is thinking.');

  try {
    const result = await api(`/api/chats/${encodeURIComponent(id)}/messages`, {method: 'POST', body: JSON.stringify({message})});
    state.pending = null;
    showConnection(result);
    // The person may have opened another chat while waiting.
    if (state.chat?.id === id) {
      state.chat = result.chat;
      drawChat();
      toLastQuestion();
      announce(`Joebot replied: ${result.reply}`);
    } else {
      toast(`Joebot answered in "${titleOf(result.chat)}".`);
    }
  } catch (error) {
    state.pending = null;
    state.failed = {chatId: id, text: message, reason: error.message};
    if (state.chat?.id === id) {
      drawChat();
      toBottom();
      announce(`No answer. ${error.message}`);
    } else {
      toast(`No answer in the other chat. ${error.message}`);
    }
  }
  refreshSend();
  refreshChats().catch(() => {});
}

// ---------- Connection ----------

// "nvidia/nemotron-3-ultra:free" reads better as "nemotron-3-ultra, free".
function shortModel(model) {
  const [id, variant] = String(model || '').split('/').at(-1).split(':');
  return variant === 'free' ? `${id}, free` : id;
}

function showConnection({provider, model}) {
  $('status').hidden = true;
  $('modelName').textContent = shortModel(model);
  $('modelName').title = [model, provider].filter(Boolean).join(' on ');
}

async function loadStatus() {
  try {
    const status = await api('/api/status');
    showConnection(status.providers?.[0] || {});
  } catch (error) {
    $('status').hidden = false;
    $('status').textContent = error.message;
  }
}

// Anchored, so "My sister's name is Ada" does not greet the wrong person.
const NAMED = /^(?:(?:my|their|his|her|(?:the )?user['\u2019]s) (?:first |full )?name is|(?:please )?call me|call the user|(?:the )?user (?:is called|is named|goes by)) (\p{Lu}[\p{L}'\u2019-]{1,20})/iu;

// Joebot greets people by name once it has been told to remember it.
function nameIn(memories) {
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
  const show = name => $('greeting').replaceChildren(name ? `${time}, ${name}.` : `${time}.`, el('br'), 'What are we solving?');
  show('');
  const name = nameIn((await api('/api/memory').catch(() => ({}))).memories || []);
  if (name) {
    show(name);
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
  let memories = [];
  let note = 'Nothing saved yet. Tell Joebot to remember something in the terminal.';
  try {
    memories = (await api('/api/memory')).memories || [];
  } catch (error) {
    note = `Could not load memory. ${error.message}`;
  }
  $('clearMemory').hidden = !memories.length;
  if (!memories.length) {
    $('memoryList').replaceChildren(el('li', {class: 'note'}, note));
    return;
  }
  $('memoryList').replaceChildren(
    ...memories.map((memory, index) => {
      const remove = el('button', {type: 'button', 'aria-label': `Forget: ${memory}`}, 'Forget');
      remove.addEventListener('click', async () => {
        try {
          await api(`/api/memory/${index}`, {method: 'DELETE'});
          await loadMemory();
          $('closeMemory').focus();
        } catch (error) {
          toast(`Could not forget that. ${error.message}`);
        }
      });
      return el('li', {}, el('span', {}, memory), remove);
    })
  );
}

async function clearMemory() {
  if (!(await confirmAction('Forget everything?', 'Everything in this list will be removed from this machine. What Joebot knows about single projects stays. This cannot be undone.', 'Forget everything'))) {
    return;
  }
  try {
    await api('/api/memory', {method: 'DELETE'});
    await loadMemory();
  } catch (error) {
    toast(`Could not clear memory. ${error.message}`);
  }
}

// ---------- Sidebar and theme ----------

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

// ---------- Start ----------

function start() {
  setTheme(savedTheme());

  $('composer').addEventListener('submit', event => {
    event.preventDefault();
    const text = $('messageInput').value;
    if (!text.trim() || state.pending) {
      return;
    }
    $('messageInput').value = '';
    resize();
    send(text);
  });
  $('messageInput').addEventListener('input', resize);
  $('messageInput').addEventListener('keydown', event => {
    // isComposing: Enter is choosing a word in an input method, not sending.
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
      event.preventDefault();
      $('composer').requestSubmit();
    }
  });
  for (const button of $('starters').querySelectorAll('button')) {
    button.addEventListener('click', () => {
      const input = $('messageInput');
      input.value = button.dataset.start;
      resize();
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    });
  }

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
  $('memoryButton').addEventListener('click', async () => {
    await loadMemory();
    $('memoryDialog').showModal();
  });
  $('closeMemory').addEventListener('click', () => $('memoryDialog').close());
  $('clearMemory').addEventListener('click', clearMemory);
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

  refreshSend();
  loadStatus();
  greet();
  refreshChats()
    .then(() => {
      const latest = state.chats.find(chat => chat.messageCount > 0);
      return latest ? openChat(latest.id) : startChat();
    })
    .catch(error => {
      startChat();
      toast(`Could not load your chats. ${error.message}`);
    });
}

// Tests load this file without a page to check the markdown code.
if (typeof document !== 'undefined' && document.getElementById('composer')) {
  start();
}
