// The pieces of a chat: what was said, the steps taken for it, and the cards
// that need an answer. Each function takes plain data and returns nodes.
import {button, copyButton, el, icon} from './dom.js';
import {markdown, said} from './markdown.js';

const MARKS = {done: 'M5 12.5l4.5 4.5L19 7.5', failed: 'M7 7l10 10M17 7L7 17'};
// A finished turn with more steps than this shows them folded.
const FOLD_AFTER = 4;

function turn(kind, speaker, ...body) {
  return el('div', {class: `turn ${kind}`}, el('span', {class: 'sr'}, `${speaker}: `), ...body);
}

export const userTurn = text => turn('user', 'You', ...said(text));

function step({note, verb, target, words, detail, state}) {
  if (note) {
    return el('li', {class: 'step-note'}, ...markdown(note));
  }
  const mark = MARKS[state] ? icon(MARKS[state]) : el('i');
  return el(
    'li',
    {class: `step ${state}`, title: [verb, target, detail].filter(Boolean).join(' ')},
    el('span', {class: 'mark', 'aria-hidden': 'true'}, mark),
    el('span', {class: 'verb'}, verb),
    el(
      'span',
      {class: 'what'},
      el('span', {class: words ? 'target words' : 'target'}, target || ''),
      ' ',
      el('span', {class: 'detail'}, state === 'running' && detail === 'Running' ? '' : detail)
    )
  );
}

function stepList(steps) {
  return el('ul', {class: 'steps'}, ...steps.map(step));
}

function foldedSteps(steps) {
  const real = steps.filter(item => !item.note);
  if (!steps.length) {
    return [];
  }
  if (real.length <= FOLD_AFTER) {
    return [stepList(steps)];
  }
  const failed = real.filter(item => item.state === 'failed').length;
  return [el('details', {class: 'worked'}, el('summary', {}, `${real.length} steps${failed ? `, ${failed} not done` : ''}`), stepList(steps))];
}

// A finished answer: its steps, the reply, and what can be done with it.
export function answerTurn({steps, reply}, actions = []) {
  return turn('assistant', 'Joebot', ...foldedSteps(steps), ...markdown(reply), el('div', {class: 'actions'}, copyButton(reply), ...actions));
}

function checklist(tasks) {
  return el(
    'ul',
    {class: 'tasks', 'aria-label': 'Checklist'},
    ...tasks.map(({task, status}) =>
      el('li', {class: `task ${status}`}, el('span', {class: 'mark', 'aria-hidden': 'true'}, status === 'done' ? icon(MARKS.done) : el('i')), el('span', {}, task), el('span', {class: 'sr'}, `, ${status}`))
    )
  );
}

const SIGNS = {add: '+', del: '-', same: ' ', gap: ' '};

function diff(rows) {
  return el(
    'div',
    {class: 'diff', tabindex: '0', role: 'group', 'aria-label': 'The change, line by line'},
    ...rows.map(({type, line, text}) =>
      type === 'gap'
        ? el('div', {class: 'row gap'}, text || '...')
        : el('div', {class: `row ${type}`}, el('span', {class: 'line'}, String(line ?? '')), el('span', {class: 'sign'}, SIGNS[type]), el('span', {class: 'words'}, text))
    )
  );
}

// What Joebot wants to do. onDecide gets once, session or deny.
export function approvalCard({title, about, warning, kind, rows, hidden, choices}, onDecide) {
  const body = kind === 'diff' ? diff(rows) : el('pre', {class: kind, tabindex: '0'}, el('code', {}, rows.join('\n')));
  const answers = choices.map(({decision, label}) =>
    button(label, {class: decision === 'once' ? 'yes' : 'plain'}, event => {
      for (const other of event.currentTarget.parentNode.children) {
        other.disabled = true;
      }
      onDecide(decision);
    })
  );
  return el(
    'section',
    {class: 'card', 'aria-label': title},
    el('h3', {}, title),
    about ? el('p', {class: 'about'}, about) : '',
    warning ? el('p', {class: 'warning'}, warning) : '',
    rows.length ? body : '',
    el('p', {class: 'warning more', hidden: ''}, 'There is more below. Scroll to the end before you say yes.'),
    hidden ? el('p', {class: 'warning'}, `${hidden} more lines are not shown here. Say no if you want to see them first, and ask for a smaller change.`) : '',
    el('div', {class: 'answers'}, ...answers)
  );
}

// onAnswer gets the text of an option, or an empty one to close the question.
export function questionCard({question, options}, onAnswer) {
  return el(
    'section',
    {class: 'card question', 'aria-label': question},
    el('h3', {}, question),
    el('div', {class: 'options'}, ...options.map(option => button(option, {class: 'plain'}, () => onAnswer(option)))),
    el('p', {class: 'about'}, options.length ? 'Or type your own answer below.' : 'Type your answer below.', ' ', button('Let Joebot decide', {class: 'link'}, () => onAnswer('')))
  );
}

function working(label) {
  return el('div', {class: 'working'}, el('span', {class: 'dots', 'aria-hidden': 'true'}, el('i'), el('i'), el('i')), el('span', {}, label));
}

// The turn being worked on.
export function liveTurn({steps, tasks, text, card, question}, {onDecide, onAnswer}) {
  const busy = steps.findLast(item => item.state === 'running');
  return turn(
    'assistant live',
    'Joebot',
    ...(steps.length ? [stepList(steps)] : []),
    ...(tasks.length ? [checklist(tasks)] : []),
    ...(card ? [approvalCard(card, onDecide)] : []),
    ...(question ? [questionCard(question, onAnswer)] : []),
    el('div', {class: 'stream'}, ...markdown(text)),
    ...(card || question ? [] : [working(busy ? 'Working' : 'Thinking')])
  );
}
