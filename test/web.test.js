import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = name => fs.readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8');

// Just enough of a page to run the markdown code from app.js in Node.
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
  addEventListener() {}
}

const context = vm.createContext({URL, document: {createElement: tag => new Node(tag), getElementById: () => null}});
vm.runInContext(read('app.js'), context);

function render(source) {
  return [...context.markdown(source)];
}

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
  assert.doesNotMatch(read('app.js'), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\b/);
  const loaded = [...read('index.html').matchAll(/<(?:script|link|img)[^>]*\s(?:src|href)="([^"]+)"/g)].map(match => match[1]);
  assert.ok(loaded.length >= 3);
  assert.ok(loaded.every(url => url.startsWith('/') || url.startsWith('data:')), loaded.join(' '));
  assert.doesNotMatch(read('style.css'), /@import|url\(/);
  assert.match(read('index.html'), /default-src 'none'; script-src 'self'/);
});
