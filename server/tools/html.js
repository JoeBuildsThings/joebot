// Turns a web page into plain text with light markdown, for a model to read.
// The page comes from a stranger, so it may be broken, huge or written to
// trick the model. Everything here takes one pass over the text, and what a
// person looking at the page could not see is left out.

const RAW = new Set(['script', 'style', 'textarea', 'title', 'iframe', 'xmp', 'noembed', 'noframes']);
const NOISE = new Set(['nav', 'footer', 'template', 'noscript', 'svg', 'button', 'select', 'dialog', 'object', 'canvas', 'video', 'audio']);
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const PARAGRAPHS = new Set(['p', 'div', 'section', 'article', 'main', 'header', 'aside', 'figure', 'figcaption', 'blockquote', 'form', 'fieldset', 'address', 'details', 'summary', 'dl', 'hr', 'body']);
// A new one of these ends the last one, so its end tag is often left out.
const OPEN_ENDED = new Set(['p', 'li', 'td', 'th', 'tr', 'dt', 'dd', 'option']);
const MAX_INDENT = 6;
// With less text than this, the main part of a page was probably not it.
const ENOUGH_CHARS = 200;

const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', hellip: '...', copy: '\u00a9', reg: '\u00ae', trade: '\u2122',
  ndash: '\u2013', mdash: '\u2014', lsquo: '\u2018', rsquo: '\u2019', ldquo: '\u201c', rdquo: '\u201d', laquo: '\u00ab', raquo: '\u00bb',
  bull: '\u2022', middot: '\u00b7', times: '\u00d7', divide: '\u00f7', minus: '\u2212', plusmn: '\u00b1', deg: '\u00b0', para: '\u00b6', sect: '\u00a7',
  larr: '\u2190', uarr: '\u2191', rarr: '\u2192', darr: '\u2193', euro: '\u20ac', pound: '\u00a3', yen: '\u00a5', cent: '\u00a2', check: '\u2713',
  le: '\u2264', ge: '\u2265', ne: '\u2260', infin: '\u221e', ensp: ' ', emsp: ' ', thinsp: ' ', shy: '', zwnj: '', zwj: ''
};

function decode(text) {
  return text.includes('&')
    ? text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|([a-z][a-z0-9]{1,30}));/gi, (whole, hex, decimal, name) => {
        if (name) {
          return NAMED[name] ?? NAMED[name.toLowerCase()] ?? whole;
        }
        const code = hex ? parseInt(hex, 16) : Number(decimal);
        return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '';
      })
    : text;
}

// Characters nobody sees can hide words for the model between the real ones.
const INVISIBLE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]|[\u{e0000}-\u{e007f}]/gu;

export function withoutInvisible(text) {
  return text.replace(INVISIBLE, '');
}

function attribute(attributes, name) {
  const match = attributes.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"']+))`, 'i'));
  return match ? decode(match[1] ?? match[2] ?? match[3] ?? '') : '';
}

function isHidden(attributes) {
  if (!/hidden|none/i.test(attributes)) {
    return false;
  }
  // Only the bare word counts. A class called hidden often shows on wide screens.
  const bare = attributes.replace(/"[^"]*"|'[^']*'/g, '""');
  return (
    /(?:^|\s)hidden(?=[\s=/]|$)/i.test(bare) ||
    /^true$/i.test(attribute(attributes, 'aria-hidden')) ||
    /display\s*:\s*none|visibility\s*:\s*hidden/i.test(attribute(attributes, 'style'))
  );
}

// Where the tag that starts at from ends, or a minus one when it is not a tag.
function tagEnd(html, from) {
  let quote = 0;
  for (let i = from + 1; i < html.length; i++) {
    const code = html.charCodeAt(i);
    if (quote) {
      quote = code === quote ? 0 : quote;
    } else if (code === 34 || code === 39) {
      quote = code;
    } else if (code === 62) {
      return i;
    } else if (code === 60) {
      return -1;
    }
  }
  return -1;
}

// Links inside the same site are shown by path alone, which saves many tokens.
function shortLink(href, base) {
  if (!href || href.startsWith('#')) {
    return null;
  }
  try {
    const url = new URL(href, base);
    const own = new URL(base);
    if (!/^https?:$/.test(url.protocol)) {
      return null;
    }
    return url.origin === own.origin ? url.pathname + url.search : url.origin + url.pathname + url.search;
  } catch {
    return null;
  }
}

// Collects the text. gap is how many line breaks come before the next words,
// and space whether a space does, so blank ones never pile up.
class Text {
  pieces = [];
  gap = 0;
  space = false;
  lead = '';
  link = null;

  write(text) {
    if (this.gap && this.pieces.length) {
      this.pieces.push('\n'.repeat(this.gap));
    } else if (this.space && this.pieces.length && !this.lead) {
      this.pieces.push(' ');
    }
    if (this.lead) {
      this.pieces.push(this.lead);
    }
    if (this.link && !this.link.open) {
      this.link.open = true;
      this.pieces.push('[');
    }
    this.pieces.push(text);
    this.gap = 0;
    this.space = false;
    this.lead = '';
  }

  words(text) {
    const clean = text.replace(/\s+/g, ' ');
    if (clean.startsWith(' ')) {
      this.space = true;
    }
    if (clean.trim()) {
      this.write(clean.trim());
      this.space = clean.endsWith(' ');
    }
  }

  breakLines(count) {
    this.gap = Math.max(this.gap, count);
  }

  endLink() {
    if (this.link?.open) {
      this.pieces.push(`](${this.link.href})`);
    }
    this.link = null;
  }
}

function convert(html, base, noise) {
  const out = new Text();
  const lists = [];
  let cells = 0;
  let inCell = false;
  let code = null;
  let skip = null;

  // Paragraphs inside a table cell or a list item stay close together.
  const paragraph = () => (inCell ? (out.space = true) : out.breakLines(lists.length ? 1 : 2));

  const text = raw => {
    if (skip || !raw) {
      return;
    }
    const plain = withoutInvisible(decode(raw));
    if (code) {
      out.pieces.push(code.empty ? plain.replace(/^\r?\n/, '') : plain);
      code = {empty: false, ended: plain.endsWith('\n')};
    } else {
      out.words(plain);
    }
  };

  const endCode = () => {
    if (code) {
      out.pieces.push(code.ended || code.empty ? '```' : '\n```');
      code = null;
      out.breakLines(2);
    }
  };

  const open = (name, attributes) => {
    if (code) {
      if (name === 'br') {
        text('\n');
      }
      return;
    }
    if (/^h[1-6]$/.test(name)) {
      paragraph();
      out.lead = `${'#'.repeat(Number(name[1]))} `;
    } else if (name === 'pre') {
      out.breakLines(2);
      out.write(`\`\`\`${`${attributes} `.match(/\blang(?:uage)?-([\w+#]+)/)?.[1] || ''}\n`);
      code = {empty: true, ended: false};
    } else if (name === 'code' || name === 'kbd') {
      out.write('`');
    } else if (name === 'a') {
      out.endLink();
      const href = shortLink(attribute(attributes, 'href'), base);
      out.link = href ? {href, open: false} : null;
    } else if (name === 'br') {
      out.breakLines(1);
    } else if (name === 'img') {
      const alt = attribute(attributes, 'alt').replace(/\s+/g, ' ').trim();
      if (alt) {
        out.space = true;
        out.write(`[image: ${withoutInvisible(alt)}]`);
      }
    } else if (name === 'ul' || name === 'ol') {
      out.breakLines(lists.length ? 1 : 2);
      lists.push(name === 'ol' ? 1 : 0);
    } else if (name === 'li') {
      out.breakLines(1);
      const number = lists.at(-1);
      out.lead = '  '.repeat(Math.min(MAX_INDENT, Math.max(0, lists.length - 1))) + (number ? `${number}. ` : '* ');
      if (number) {
        lists[lists.length - 1]++;
      }
    } else if (name === 'table') {
      paragraph();
    } else if (name === 'tr') {
      out.breakLines(1);
      cells = 0;
      inCell = false;
    } else if (name === 'td' || name === 'th') {
      if (cells++) {
        out.pieces.push(' |');
        out.space = true;
      }
      inCell = true;
    } else if (name === 'dt' || name === 'dd') {
      out.breakLines(1);
    } else if (PARAGRAPHS.has(name)) {
      paragraph();
    }
  };

  const close = name => {
    if (name === 'pre') {
      endCode();
    } else if (code) {
      return;
    } else if (name === 'code' || name === 'kbd') {
      out.pieces.push('`');
    } else if (name === 'a') {
      out.endLink();
    } else if (name === 'ul' || name === 'ol') {
      lists.pop();
      out.lead = '';
      out.breakLines(lists.length ? 1 : 2);
    } else if (name === 'td' || name === 'th') {
      inCell = false;
    } else if (name === 'table') {
      inCell = false;
      out.breakLines(2);
    } else if (/^h[1-6]$/.test(name)) {
      out.lead = '';
      paragraph();
    } else if (PARAGRAPHS.has(name)) {
      paragraph();
    }
  };

  let at = 0;
  while (at < html.length) {
    const next = html.indexOf('<', at);
    if (next < 0) {
      text(html.slice(at));
      break;
    }
    text(html.slice(at, next));
    if (html.startsWith('<!--', next)) {
      const end = html.indexOf('-->', next + 4);
      at = end < 0 ? html.length : end + 3;
      continue;
    }
    const isTag = /[a-z/!?]/i.test(html[next + 1] || '');
    const end = isTag ? tagEnd(html, next) : -1;
    if (end < 0) {
      text('<');
      at = next + 1;
      continue;
    }
    at = end + 1;
    const [, closing, tag = '', attributes = ''] = html.slice(next, end).match(/^<(\/?)([a-z][^\s/]*)?([^]*)$/i) || [];
    const name = tag.toLowerCase();
    if (!name) {
      continue;
    }
    if (!closing && RAW.has(name)) {
      const finish = new RegExp(`</${name}`, 'gi');
      finish.lastIndex = at;
      at = finish.exec(html)?.index ?? html.length;
      continue;
    }
    if (skip) {
      if (name !== skip.name) {
        continue;
      }
      if (closing) {
        skip = --skip.depth ? skip : null;
        continue;
      }
      if (!OPEN_ENDED.has(name)) {
        skip.depth++;
        continue;
      }
      skip = null;
    }
    if (!closing && !VOID.has(name) && ((noise && NOISE.has(name)) || isHidden(attributes))) {
      skip = {name, depth: 1};
      continue;
    }
    if (closing) {
      close(name);
    } else if (!(VOID.has(name) && isHidden(attributes))) {
      open(name, attributes);
    }
  }
  endCode();
  out.endLink();
  return out.pieces.join('').trim();
}

// Some pages say that their links start somewhere else.
function ownBase(html, address) {
  try {
    return new URL(attribute(html.match(/<base\s([^<>]*)>/i)?.[1] || '', 'href') || address, address).href;
  } catch {
    return address;
  }
}

// What the page itself marks as its main part. Several articles are usually a
// list of teasers beside the real text, so an article counts only when alone.
function mainPart(html) {
  const lower = html.toLowerCase();
  for (const [name, most] of [['main', Infinity], ['article', 1]]) {
    const starts = [...lower.matchAll(new RegExp(`<${name}[\\s>]`, 'g'))];
    const end = lower.lastIndexOf(`</${name}`);
    if (starts.length && starts.length <= most && end > starts[0].index) {
      return html.slice(starts[0].index, end);
    }
  }
  return '';
}

export function pageText(html, address) {
  const base = ownBase(html, address);
  const title = withoutInvisible(decode(html.match(/<title[^<>]*>([^<]*)/i)?.[1] || '')).replace(/\s+/g, ' ').trim();
  const main = convert(mainPart(html), base, true);
  if (main.length >= ENOUGH_CHARS) {
    return {title, text: main};
  }
  const whole = convert(html, base, true);
  return {title, text: whole || convert(html, base, false)};
}
