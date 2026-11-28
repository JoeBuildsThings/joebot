import {asciiOnly} from '../../server/platform.js';

// Every symbol the TUI draws, in a Unicode and a plain ASCII set. The ASCII
// set avoids dashes on purpose: rules use = and borders use + = |.
const UNICODE = {
  dot: '●',
  prompt: '❯',
  elbow: '⎿',
  sep: '·',
  ellipsis: '…',
  rule: '─',
  bullet: '•',
  bar: '│',
  frames: ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏'],
  border: 'round'
};

const ASCII = {
  dot: '*',
  prompt: '>',
  elbow: '|',
  sep: '|',
  ellipsis: '...',
  rule: '=',
  bullet: '*',
  bar: '|',
  frames: ['.  ', '.. ', '...', ' ..', '  .', '   '],
  border: {topLeft: '+', top: '=', topRight: '+', right: '|', bottomRight: '+', bottom: '=', bottomLeft: '+', left: '|'}
};

export const g = asciiOnly ? ASCII : UNICODE;
export const ascii = asciiOnly;
