import {asciiOnly} from '../../server/platform.js';

// Every symbol the TUI draws, in a Unicode and a plain ASCII set. The ASCII
// set avoids dashes on purpose: rules use = and borders use + = |.
const UNICODE = {
  reply: '◆',
  ok: '✓',
  fail: '✕',
  run: '○',
  note: '›',
  prompt: '❯',
  sep: '·',
  ellipsis: '…',
  rule: '─',
  bullet: '•',
  bar: '│',
  turn: '▌',
  frames: ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'],
  border: 'round'
};

const ASCII = {
  reply: '*',
  ok: '+',
  fail: 'x',
  run: 'o',
  note: '>',
  prompt: '>',
  sep: '|',
  ellipsis: '...',
  rule: '=',
  bullet: '*',
  bar: '|',
  turn: '|',
  frames: ['.  ', '.. ', '...', ' ..', '  .', '   '],
  border: {topLeft: '+', top: '=', topRight: '+', right: '|', bottomRight: '+', bottom: '=', bottomLeft: '+', left: '|'}
};

export const g = asciiOnly ? ASCII : UNICODE;
export const ascii = asciiOnly;

// The wordmark is kept as pixels, two sizes, and drawn with half blocks so
// each terminal row holds two pixel rows and the letters keep their shape.
const LARGE = {
  J: ['......##', '......##', '......##', '......##', '......##', '......##', '......##', '##....##', '########', '.######.'],
  O: ['.######.', '########', '##....##', '##....##', '##....##', '##....##', '##....##', '##....##', '########', '.######.'],
  E: ['#######', '#######', '##.....', '##.....', '######.', '######.', '##.....', '##.....', '#######', '#######'],
  B: ['#######.', '########', '##....##', '##....##', '#######.', '#######.', '##....##', '##....##', '########', '#######.'],
  T: ['########', '########', '...##...', '...##...', '...##...', '...##...', '...##...', '...##...', '...##...', '...##...']
};

const SMALL = {
  J: ['...##', '...##', '...##', '...##', '##.##', '.###.'],
  O: ['.####.', '##..##', '##..##', '##..##', '##..##', '.####.'],
  E: ['#####', '##...', '####.', '##...', '##...', '#####'],
  B: ['#####.', '##..##', '#####.', '##..##', '##..##', '#####.'],
  T: ['######', '..##..', '..##..', '..##..', '..##..', '..##..']
};

const WORD = ['J', 'O', 'E', 'B', 'O', 'T'];

function pixelRows(font, gap) {
  return font.J.map((_, y) => WORD.map(letter => font[letter][y]).join('.'.repeat(gap)));
}

function halfBlocks(rows) {
  const lines = [];
  for (let y = 0; y < rows.length; y += 2) {
    lines.push(
      [...rows[y]]
        .map((top, x) => {
          const low = rows[y + 1][x] === '#';
          return top === '#' ? (low ? '█' : '▀') : low ? '▄' : ' ';
        })
        .join('')
    );
  }
  return lines;
}

// The biggest wordmark that fits: five rows on a roomy terminal, three on a
// phone, and an empty list when only plain text will do.
export function wordmark(width, rows = 24, plain = asciiOnly) {
  const options = plain
    ? [pixelRows(SMALL, 1).filter((_, y) => y !== 3).map(row => row.replaceAll('.', ' '))]
    : [halfBlocks(pixelRows(LARGE, 2)), halfBlocks(pixelRows(SMALL, 1))];
  if (rows < 20 && options.length > 1) {
    options.shift();
  }
  return options.find(lines => lines[0].length <= width) || [];
}
