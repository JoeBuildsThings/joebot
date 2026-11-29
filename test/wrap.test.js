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
