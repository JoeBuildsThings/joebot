// The /memory command: shows what is remembered here, and forgets one fact by
// its number without spending a model request.
import {listMemories, removeMemory} from '../server/ai/memory.js';
import {shortPath} from './sessions.js';

export const listTitle = ({title, folder}) => (folder ? `Only in ${shortPath(folder)}` : title);

export function memoryCommand(arg = '') {
  const lists = listMemories();
  const all = lists.flatMap(({scope, facts}) => facts.map(fact => ({scope, fact})));
  const [verb, number, ...extra] = arg.trim().split(/\s+/);

  if (verb.toLowerCase() === 'forget' && !extra.length) {
    const chosen = /^\d+$/.test(number || '') ? all[Number(number) - 1] : null;
    if (!chosen) {
      return all.length ? `Pick a number from 1 to ${all.length}, like /memory forget 1. /memory shows the list.` : 'There is nothing to forget here.';
    }
    removeMemory(chosen.fact, chosen.scope);
    return `Forgotten: ${chosen.fact}`;
  }
  if (verb) {
    return 'Use /memory to see the list, or /memory forget 1 to remove one.';
  }

  let count = 0;
  const parts = lists.map(({title, folder, file, facts, unread}) =>
    [
      `**${listTitle({title, folder})}**`,
      ...(facts.length ? facts.map(fact => `${++count}. ${fact}`) : ['Nothing yet.']),
      ...(unread ? [`The oldest ${unread} no longer fit in a request, so they are kept but not read. Forget some to make room.`] : []),
      `Kept in \`${shortPath(file)}\``
    ].join('\n')
  );
  const hint = count ? 'Remove one with /memory forget and its number, or edit the file.' : 'Say "remember that ..." and JOEBOT will keep it.';
  return [...parts, hint].join('\n\n');
}
