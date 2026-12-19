import test from 'node:test';
import assert from 'node:assert/strict';
import {wrapInline} from '../cli/tui/components.jsx';

test('prose wraps at word boundaries with no leading spaces and spans kept whole', () => {
  const rows = wrapInline('A decent used laptop can be a smart buy for coding, run `npm run test` and keep **two words** together.', 20);
  for (const row of rows) {
    assert.ok(!row.startsWith(' '), row);
    assert.ok(row.replace(/`|\*\*/g, '').length <= 20 || !row.includes(' '), row);
  }
  assert.ok(rows.some(row => row.includes('`npm run test`')));
  assert.ok(rows.some(row => row.includes('**two words**')));
});

test('a token longer than the line stays next to its list number', () => {
  const rows = wrapInline('1. 057bb26d-f629-46e8-9851-92b8dc8c788c_removalai_preview.png', 30);
  assert.ok(rows[0].startsWith('1. 057bb26d'), rows[0]);
  for (const row of rows) {
    assert.ok(row.length <= 30, row);
  }
  assert.equal(rows.join('').replace(/\s/g, ''), '1.057bb26d-f629-46e8-9851-92b8dc8c788c_removalai_preview.png');
});

test('tool summaries use the singular for one item', async () => {
  const {count} = await import('../cli/tui/components.jsx');
  assert.equal(count(1, 'entry', 'entries'), '1 entry');
  assert.equal(count(14, 'entry', 'entries'), '14 entries');
  assert.equal(count(1, 'line'), '1 line');
  assert.equal(count(0, 'result'), '0 results');
});

test('a long message echo wraps under its first word, not at column 0', async () => {
  const {bandLines} = await import('../cli/tui/components.jsx');
  const lines = bandLines('Find where the free tier limit is explained. Just the file name.', 30);
  assert.ok(lines.length > 1);
  for (const line of lines) {
    assert.equal(line.length, 30);
  }
  for (const line of lines.slice(1)) {
    assert.match(line, /^ {3}\S/);
  }
  assert.ok(bandLines('x'.repeat(70), 30).every(line => line.length === 30));
});
