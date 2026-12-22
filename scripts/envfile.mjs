// Edits .env without disturbing anything else in it. A null value turns the
// setting off by removing its line.
export function mergeEnv(text, changes) {
  const lines = String(text || '').split(/\r?\n/);
  const left = new Map(Object.entries(changes));
  const out = [];
  for (const line of lines) {
    const name = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/)?.[1];
    if (name && Object.hasOwn(changes, name)) {
      // Later copies of the same setting would win, so drop them all.
      if (left.has(name) && changes[name] !== null) {
        out.push(`${name}=${changes[name]}`);
      }
      left.delete(name);
    } else {
      out.push(line);
    }
  }
  while (out.length && out.at(-1) === '') {
    out.pop();
  }
  for (const [name, value] of left) {
    if (value !== null) {
      out.push(`${name}=${value}`);
    }
  }
  return out.join('\n') + '\n';
}

// A value that .env would cut short or misread.
export function unsafeValue(value) {
  return /[\s#'"`\\]/.test(value);
}
