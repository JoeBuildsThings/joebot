import test from 'node:test';
import assert from 'node:assert/strict';
import {setClientForTests} from '../server/tools/composio.js';
import {tools} from '../server/tools/index.js';

function fakeClient(log) {
  return {
    connectedAccounts: {list: async query => (log.push(['list', query]), {items: [{id: 'a'}]})},
    toolkits: {authorize: async () => ({redirectUrl: 'https://connect'})},
    tools: {
      getRawComposioTools: async query => (log.push(['search', query]), [{slug: 'GMAIL_SEND_EMAIL', description: 'Send mail', inputParameters: {properties: {to: {type: 'string'}}}}]),
      getRawComposioToolBySlug: async slug => ({slug, version: '20260101_00'}),
      execute: async (slug, body) => (log.push(['execute', slug, body]), {successful: true, data: {id: 1}})
    }
  };
}

test('first call searches without approval, second runs with real arguments and version', async () => {
  const log = [];
  setClientForTests(fakeClient(log));
  const tool = tools.use_composio;
  assert.equal(tool.requiresApproval({request: 'send mail', app: 'gmail'}), false);
  const found = await tool.execute({request: 'send mail', app: 'gmail'});
  assert.equal(found.status, 'choose');
  assert.equal(found.actions[0].slug, 'GMAIL_SEND_EMAIL');
  assert.deepEqual(log[0], ['list', {userIds: ['default'], toolkitSlugs: ['gmail']}]);

  const call = {request: 'send mail', action: 'GMAIL_SEND_EMAIL', arguments_json: '{"to":"a@b.c"}'};
  assert.equal(tool.requiresApproval(call), true);
  const ran = await tool.execute(call);
  assert.equal(ran.status, 'ok');
  assert.deepEqual(log.at(-1), ['execute', 'GMAIL_SEND_EMAIL', {userId: 'default', version: '20260101_00', arguments: {to: 'a@b.c'}}]);
});
