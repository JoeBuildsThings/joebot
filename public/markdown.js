// Turns what Joebot and the person write into nodes for the page.
import {copyButton, el} from './dom.js';

const INLINE = /(`+)([\s\S]+?)\1(?!`)|\*\*([\s\S]+?)\*\*|\*([^\s*](?:[^*\n]*[^\s*])?)\*|\[([^\]\n]+)\]\(([^\s)]+)\)|(https?:\/\/[^\s<>"'`]+)/g;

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
export function markdown(source) {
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

// What the person typed is shown as typed. Only fenced code is set apart.
export function said(text) {
  return String(text)
    .split(/^(```[^\n`]*\n[\s\S]*?\n```[ \t]*)$/m)
    .filter(part => part.trim())
    .map(part => {
      const fence = part.match(/^```\s*([\w+#.-]*)[^\n]*\n([\s\S]*?)\n```\s*$/);
      return fence ? codeBlock(fence[1], fence[2]) : el('div', {class: 'said'}, part.trim());
    });
}
