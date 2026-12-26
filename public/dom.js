// Small helpers for building the page. Everything shown is made of nodes and
// text, so a message, a file or a title can never become live markup.

export function el(tag, props = {}, ...children) {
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

export function icon(path) {
  const space = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(space, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const line = document.createElementNS(space, 'path');
  line.setAttribute('d', path);
  svg.append(line);
  return svg;
}

export function announce(text) {
  document.getElementById('announcer').textContent = text;
}

export function toast(text) {
  const node = el('div', {class: 'toast'}, text);
  document.getElementById('toasts').append(node);
  setTimeout(() => node.remove(), 8000);
}

export function button(label, props, onClick) {
  const node = el('button', {type: 'button', ...props}, ...[label].flat());
  node.addEventListener('click', onClick);
  return node;
}

export function copyButton(text, name = 'Copy') {
  const label = el('span', {}, name);
  return button([icon('M9 9h11v11H9zM5 15H4V4h11v1'), label], {class: 'copy'}, async () => {
    try {
      await navigator.clipboard.writeText(text);
      label.textContent = 'Copied';
      announce('Copied.');
    } catch {
      label.textContent = 'Failed';
      toast('The browser blocked copying. Select the text and copy it by hand.');
    }
    setTimeout(() => {
      label.textContent = name;
    }, 2000);
  });
}
