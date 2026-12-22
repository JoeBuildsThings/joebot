// A small line diff for the approval card.
const CONTEXT = 2;
// Past this many comparisons the changed middle is shown as one block, so a
// huge rewrite cannot freeze a slow phone.
const MAX_CELLS = 4_000_000;

function splitLines(text) {
  if (!text) {
    return [];
  }
  return text.replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
}

// Which lines of a and b pair up, by longest common subsequence.
function middle(a, b) {
  const rows = [];
  if (a.length * b.length > MAX_CELLS) {
    return [...a.map(text => ['del', text]), ...b.map(text => ['add', text])];
  }
  const width = b.length + 1;
  const table = new Uint32Array((a.length + 1) * width);
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      table[i * width + j] =
        a[i] === b[j] ? table[(i + 1) * width + j + 1] + 1 : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
    }
  }
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      rows.push(['same', a[i]]);
      i++;
      j++;
    } else if (j >= b.length || (i < a.length && table[(i + 1) * width + j] >= table[i * width + j + 1])) {
      rows.push(['del', a[i++]]);
    } else {
      rows.push(['add', b[j++]]);
    }
  }
  return rows;
}

// Rows are {type, line, text}: add, del, same, or gap for lines left out.
// line is the number in the new file, or in the old one for a removed line.
export function diffLines(before, after) {
  const a = splitLines(before);
  const b = splitLines(after);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    start++;
  }
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) {
    end++;
  }
  const raw = [
    ...a.slice(0, start).map(text => ['same', text]),
    ...middle(a.slice(start, a.length - end), b.slice(start, b.length - end)),
    ...a.slice(a.length - end).map(text => ['same', text])
  ];

  let oldLine = 0;
  let newLine = 0;
  const all = raw.map(([type, text]) => {
    oldLine += type === 'add' ? 0 : 1;
    newLine += type === 'del' ? 0 : 1;
    return {type, text, line: type === 'del' ? oldLine : newLine};
  });

  const near = new Uint8Array(all.length);
  all.forEach((row, index) => {
    if (row.type !== 'same') {
      near.fill(1, Math.max(0, index - CONTEXT), index + CONTEXT + 1);
    }
  });
  const rows = [];
  all.forEach((row, index) => {
    if (near[index]) {
      rows.push(row);
    } else if (rows.length && rows.at(-1).type !== 'gap') {
      rows.push({type: 'gap', text: '', line: null});
    }
  });
  if (rows.at(-1)?.type === 'gap') {
    rows.pop();
  }
  const total = type => all.filter(row => row.type === type).length;
  return {rows, added: total('add'), removed: total('del')};
}
