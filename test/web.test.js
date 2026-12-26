import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = name => fs.readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8');

// Just enough of a page to build nodes in Node.
class Node {
  constructor(tag) {
    Object.assign(this, {tag, attributes: {}, children: [], className: ''});
  }
  append(...children) {
    this.children.push(...children);
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  addEventListener(name, run) {
    this[`on${name}`] = run;
  }
}

globalThis.document = {createElement: tag => new Node(tag), createElementNS: (space, tag) => new Node(tag), getElementById: () => null};
const {markdown} = await import('../public/markdown.js');
const {answerTurn, approvalCard, liveTurn, questionCard} = await import('../public/turns.js');
const {chatItem, nameIn} = await import('../public/app.js');

const render = source => markdown(source);

function all(nodes, tag) {
  return nodes.flatMap(node => (node instanceof Node ? [...(node.tag === tag ? [node] : []), ...all(node.children, tag)] : []));
}

function text(node) {
  return typeof node === 'string' ? node : node.children.map(text).join('');
}

test('headings, lists, code and tables become real elements', () => {
  const nodes = render('## Plan\n\n1. one\n2. two\n   * inner\n\n```js\nlet a = "<b>";\n```\n\n| a | b |\n|---|---|\n| 1 | 2 |');
  assert.deepEqual(nodes.map(node => node.tag), ['h3', 'ol', 'div', 'div']);
  assert.equal(nodes[1].children.length, 2);
  assert.equal(all(nodes, 'ul').length, 1);
  assert.equal(text(all(nodes, 'pre')[0]), 'let a = "<b>";');
  assert.deepEqual(all(nodes, 'td').map(text), ['1', '2']);
});

test('markup in a reply stays text', () => {
  const nodes = render('<img src=x onerror=alert(1)> **<script>alert(2)</script>**');
  assert.equal(all(nodes, 'img').length + all(nodes, 'script').length, 0);
  assert.equal(nodes.map(text).join(''), '<img src=x onerror=alert(1)> <script>alert(2)</script>');
});

test('only web addresses become links, and they open safely', () => {
  const links = all(render('[a](javascript:alert(1)) [b](data:text/html,x) [c](https://ok.example/x) see http://ok.example/y.'), 'a');
  assert.deepEqual(links.map(link => link.attributes.href), ['https://ok.example/x', 'http://ok.example/y']);
  assert.ok(links.every(link => link.attributes.rel === 'noopener noreferrer'));
});

test('an unclosed code block and odd input do not hang or throw', () => {
  assert.equal(text(all(render('```\nstill writing'), 'pre')[0]), 'still writing');
  for (const odd of ['', null, '|', '| a |\n|', '*', '**', '- ', '1.', '>', '```', '`'.repeat(500), '*a '.repeat(3000)]) {
    render(odd);
  }
});

test('the page never writes raw HTML and loads nothing from outside', () => {
  for (const file of fs.readdirSync(new URL('../public', import.meta.url)).filter(name => name.endsWith('.js'))) {
    assert.doesNotMatch(read(file), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\b/, file);
  }
  const loaded = [...read('index.html').matchAll(/<(?:script|link|img)[^>]*\s(?:src|href)="([^"]+)"/g)].map(match => match[1]);
  assert.ok(loaded.length >= 3);
  assert.ok(loaded.every(url => /^\/[^/]/.test(url)), loaded.join(' '));
  assert.doesNotMatch(read('style.css'), /@import/);
  const files = [...read('style.css').matchAll(/url\(["']?([^"')]+)/g)].map(match => match[1]);
  assert.ok(files.every(url => /^\/[^/]/.test(url)), files.join(' '));
  for (const url of [...files, '/logo.svg']) {
    assert.ok(fs.existsSync(new URL(`../public${url}`, import.meta.url)), url);
  }
  assert.match(read('index.html'), /default-src 'none'; script-src 'self'/);
});

test('colouring code never changes its text', () => {
  const sources = [
    ['js', 'const a = "x // not a comment"; // note\nreturn a1 <= 2.5;'],
    ['py', "def f(x):  # it's fine\n    return 'a' + \"b\""],
    ['', 'plain "text" 1 if'],
    ['js', '/* open'],
    ['js', '"'.repeat(5000)]
  ];
  for (const [language, source] of sources) {
    const [block] = render(`\`\`\`${language}\n${source}\n\`\`\``);
    assert.equal(text(all([block], 'pre')[0]), source);
  }
});

test('the greeting uses only the owner\'s name', () => {
  assert.equal(nameIn(['Likes tea', 'My name is Joe']), 'Joe');
  assert.equal(nameIn(['Call the user Ada.']), 'Ada');
  assert.equal(nameIn(["User's name is Ada, a student"]), 'Ada');
  assert.equal(nameIn(["My sister's name is Ada", 'Has a dog called Rex', '<b>']), '');
});

const classes = nodes => nodes.flatMap(node => (node instanceof Node ? [node.className, ...classes(node.children)] : []));

test('the list of chats names the folder of one from elsewhere, and no numbers', () => {
  assert.equal(text(chatItem({number: 10012, title: 'Fix the total', folder: null})), 'Fix the total');
  assert.equal(text(chatItem({number: 10013, title: 'Empty sitemap', folder: '~/blog'})), 'Empty sitemapin ~/blog');
});

test('a card shows every line it was given and offers only its own choices', () => {
  const decided = [];
  const rows = [{type: 'same', line: 1, text: 'a'}, {type: 'del', line: 2, text: '<b>old</b>'}, {type: 'add', line: 2, text: 'new'}];
  const card = approvalCard({title: 'Make this change?', about: 'x.js', kind: 'diff', rows, hidden: 0, choices: [{decision: 'once', label: 'Yes'}, {decision: 'deny', label: 'No'}]}, decision => decided.push(decision));
  assert.match(text(card), /2-<b>old<\/b>2\+new/);
  const buttons = all([card], 'button');
  assert.deepEqual(buttons.map(text), ['Yes', 'No']);
  buttons[1].onclick({currentTarget: {parentNode: {children: buttons}}});
  assert.deepEqual(decided, ['deny']);
  assert.ok(buttons.every(button => button.disabled), 'one press is all it takes');

  const long = approvalCard({title: 'Run this command?', about: '', kind: 'command', rows: ['echo'], hidden: 12, choices: []}, () => {});
  assert.match(text(long), /12 more lines are not shown/);
  const picture = approvalCard({title: 'Replace this file?', about: '', warning: 'This replaces a file that is not text.', kind: 'text', rows: ['x'], hidden: 0, choices: []}, () => {});
  assert.match(text(picture), /not text/);
});

test('a question can be answered by a press, in words, or left to Joebot', () => {
  const answers = [];
  const card = questionCard({question: 'Which?', options: ['This', 'That']}, answer => answers.push(answer));
  const buttons = all([card], 'button');
  buttons[1].onclick();
  buttons[2].onclick();
  assert.deepEqual(answers, ['That', '']);
  assert.match(text(card), /type your own answer/);
});

test('the work in progress says what it is doing, and stops saying so when it needs an answer', () => {
  const live = {steps: [{verb: 'Read', target: 'a.js', detail: 'Running', state: 'running'}], tasks: [{task: 'Read', status: 'doing'}], text: 'So far', card: null, question: null};
  assert.match(text(liveTurn(live, {})), /Read.*a\.js.*So far.*Working/);
  const asking = {...live, card: {title: 'Run this command?', about: '', kind: 'command', rows: ['x'], hidden: 0, choices: []}};
  assert.doesNotMatch(text(liveTurn(asking, {})), /Working/);
});

test('many finished steps are folded, and the fold says when one failed', () => {
  const step = state => ({verb: 'Read', target: 'a.js', detail: '1 line', state});
  const few = answerTurn({steps: [step('done')], reply: 'ok'});
  assert.equal(all([few], 'details').length, 0);
  const many = answerTurn({steps: [...Array.from({length: 5}, () => step('done')), step('failed')], reply: 'ok'});
  assert.equal(text(all([many], 'summary')[0]), '6 steps, 1 not done');
});
