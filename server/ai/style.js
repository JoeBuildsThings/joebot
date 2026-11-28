// Models ignore the no dashes rule often enough that replies are cleaned
// before display and history. Code spans and fenced blocks are left alone.
// Dash characters are written as escapes so none appear in this source.
const RANGE = /(\d)\s*[\u2012\u2013]\s*(\d)/g;
const DASH = /\s*[\u2012-\u2015]\s*/g;
const HYPHEN = /[\u2010\u2011]/g;

export function cleanDashes(text) {
  if (typeof text !== 'string' || !text) {
    return text;
  }
  return text
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/)
    .map((part, index, parts) => {
      if (index % 2 === 1) {
        return part;
      }
      // A part right after a code span does not start a real line.
      const startsLine = index === 0 || parts[index - 1].endsWith('\n');
      return part
        .replace(RANGE, '$1 to $2')
        .replace(DASH, ', ')
        .replace(HYPHEN, '-')
        .replace(/,\s*([,.;:!?])/g, '$1')
        .replace(/^, /gm, (match, offset) => (offset === 0 && !startsLine ? match : ''));
    })
    .join('');
}
