import test from 'node:test';
import assert from 'node:assert/strict';
import {nodeTooOld} from '../server/nodecheck.js';

test('old Node versions are refused before startup, current ones pass', () => {
  assert.equal(nodeTooOld('18.19.1'), true);
  assert.equal(nodeTooOld('20.11.1'), true);
  assert.equal(nodeTooOld('20.12.0'), false);
  assert.equal(nodeTooOld('22.23.5'), false);
  assert.equal(nodeTooOld('26.0.0'), false);
});
