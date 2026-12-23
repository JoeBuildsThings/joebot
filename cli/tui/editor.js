// The message being typed, as {text, cursor}. It can hold several lines, so
// pasted code keeps its shape.

const at = (text, cursor) => ({text, cursor});

// Pasted text with every kind of line ending made the same, and without the
// control characters that could move the terminal's cursor.
export function cleanPaste(text) {
  return String(text)
    .replace(/\r\n?/g, '\n')
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '');
}

export function insert({text, cursor}, added) {
  return at(text.slice(0, cursor) + added + text.slice(cursor), cursor + added.length);
}

export function lineStart({text, cursor}) {
  return at(text, cursor ? text.lastIndexOf('\n', cursor - 1) + 1 : 0);
}

export function lineEnd({text, cursor}) {
  const end = text.indexOf('\n', cursor);
  return at(text, end < 0 ? text.length : end);
}

// One line up or down in the same column, or null at the first or last line.
export function moveLine(editor, step) {
  const {text, cursor} = editor;
  const start = lineStart(editor).cursor;
  const column = cursor - start;
  if (step < 0) {
    if (!start) {
      return null;
    }
    const above = lineStart(at(text, start - 1)).cursor;
    return at(text, Math.min(above + column, start - 1));
  }
  const end = lineEnd(editor).cursor;
  if (end === text.length) {
    return null;
  }
  return at(text, Math.min(end + 1 + column, lineEnd(at(text, end + 1)).cursor));
}

// A backslash right before Enter means a new line. It works on every
// keyboard and terminal, phones included.
export function continueLine({text, cursor}) {
  return text[cursor - 1] === '\\' ? at(`${text.slice(0, cursor - 1)}\n${text.slice(cursor)}`, cursor) : null;
}

const WIDE = /\p{Extended_Pictographic}|[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]/u;
const columns = char => (char === '\t' || WIDE.test(char) ? 2 : 1);

// The rows to draw: as many as fit in max, around the cursor. Each row is
// {before, cursor, after}, where cursor is null away from the cursor.
export function editorRows({text, cursor}, width, max) {
  const rows = [];
  let row = {start: 0, end: 0};
  let used = 0;
  let index = 0;
  const close = next => {
    rows.push(row);
    row = {start: next, end: next};
    used = 0;
  };
  for (const char of text) {
    if (char === '\n') {
      close(index + 1);
    } else {
      const size = columns(char);
      if (used + size > width) {
        close(index);
      }
      used += size;
      row.end = index + char.length;
    }
    index += char.length;
  }
  // The cursor block after a full row needs a row of its own.
  if (cursor === text.length && used >= width) {
    close(index);
  }
  rows.push(row);

  const here = rows.findLastIndex(item => item.start <= cursor);
  const first = Math.max(0, Math.min(here - Math.floor(max / 2), rows.length - max));
  const show = value => value.replace(/\t/g, '  ');
  const view = rows.slice(first, first + max).map((item, i) => {
    if (first + i !== here) {
      return {before: show(text.slice(item.start, item.end)), cursor: null, after: ''};
    }
    const under = cursor < item.end ? String.fromCodePoint(text.codePointAt(cursor)) : '';
    return {
      before: show(text.slice(item.start, cursor)),
      cursor: show(under) || ' ',
      after: show(text.slice(cursor + under.length, item.end))
    };
  });
  return {view, above: first, below: rows.length - first - view.length};
}
