// Models ignore the no dashes rule often enough that replies are cleaned
// before display and history. Code spans and fenced blocks are left alone.
export function cleanDashes(text) {
  if (typeof text !== 'string' || !text) {
    return text;
  }
  return text
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/)
    .map((part, index) => {
      if (index % 2 === 1) {
        return part;
      }
      return part
        .replace(/(\d)\s*[‒–]\s*(\d)/g, '$1 to $2')
        .replace(/\s*[‒-―]\s*/g, ', ')
        .replace(/[‐‑]/g, '-')
        .replace(/,\s*([,.;:!?])/g, '$1')
        .replace(/^, /gm, '');
    })
    .join('');
}
