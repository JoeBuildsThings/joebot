import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {builtinModules} from 'node:module';

// Phones and laptops install with npm ci, sometimes without dev packages, so
// every package the running app imports must be a real dependency.
const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
const runtime = new Set(Object.keys(pkg.dependencies || {}));
const builtins = new Set(builtinModules.flatMap(name => [name, `node:${name}`]));

function sources(dir) {
  return fs.readdirSync(dir, {withFileTypes: true}).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === 'node_modules' ? [] : sources(full);
    }
    return /\.(m?js|jsx)$/.test(entry.name) ? [full] : [];
  });
}

function packageName(specifier) {
  const parts = specifier.split('/');
  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : parts[0];
}

test('every package the app imports at runtime is listed in dependencies', () => {
  const missing = [];
  for (const file of ['bin', 'server', 'cli'].flatMap(sources)) {
    const text = fs.readFileSync(file, 'utf8');
    for (const [, specifier] of text.matchAll(/(?:from\s+|import\s*\(\s*)['"]([^'"]+)['"]/g)) {
      if (specifier.startsWith('.') || builtins.has(specifier) || builtins.has(specifier.split('/')[0])) {
        continue;
      }
      const name = packageName(specifier);
      if (!runtime.has(name)) {
        missing.push(`${file} imports ${name}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test('no dependency is declared but never imported', () => {
  const code = ['bin', 'server', 'cli'].flatMap(sources).map(file => fs.readFileSync(file, 'utf8')).join('\n');
  const unused = [...runtime].filter(name => !code.includes(`'${name}`) && !code.includes(`"${name}`));
  assert.deepEqual(unused, []);
});
