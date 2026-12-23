// joebot -p "question": one answer on standard output, then exit, for scripts
// and pipes. Nobody is there to approve anything, so it can only read.
import Agent from './agent.js';

const MAX_PIPED_CHARS = 100000;
const FIRST_BYTE_MS = 3000;

// Text piped in. A script can leave standard input open with nothing to say,
// so stop waiting if the first bytes do not come.
export function readPiped(input = process.stdin, wait = FIRST_BYTE_MS) {
  if (input.isTTY) {
    return Promise.resolve('');
  }
  return new Promise((resolve, reject) => {
    let text = '';
    const timer = setTimeout(() => finish(), wait);
    const finish = () => {
      clearTimeout(timer);
      input.removeAllListeners();
      input.destroy?.();
      resolve(text);
    };
    input.setEncoding('utf8');
    input.on('data', chunk => {
      clearTimeout(timer);
      text += chunk;
      if (text.length > MAX_PIPED_CHARS) {
        clearTimeout(timer);
        input.removeAllListeners();
        input.destroy?.();
        reject(new Error(`Too much was piped in. The limit is ${MAX_PIPED_CHARS} characters.`));
      }
    });
    input.on('end', finish);
    input.on('error', reject);
  });
}

export async function oneShot(question) {
  const piped = (await readPiped()).trim();
  const input = [question.trim(), piped].filter(Boolean).join('\n\n');
  if (!input) {
    throw new Error('Nothing to ask. Use: joebot -p "your question"');
  }
  const agent = new Agent();
  process.once('SIGINT', () => {
    agent.abort();
    process.exitCode = 130;
  });
  const result = await agent.ask(input, {readOnly: true, said: question.trim() || input});
  process.stdout.write(`${result.reply}\n`);
  if (result.notice) {
    console.error(result.notice);
  }
  if (result.stopped || result.notice) {
    process.exitCode ||= 1;
  }
}
