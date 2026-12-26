// A small MCP server for tests: node mcpserver.js old|new|quiet [stdio|http]
// old speaks the protocol of 2025, with its opening handshake. new speaks the
// one of 2026, without it. quiet is old and ignores what it does not know.
// MCP_TEST_LOG names a file where each start is written down.
import fs from 'node:fs';
import http from 'node:http';
import readline from 'node:readline';

const [, , era, transport = 'stdio'] = process.argv;
const modern = era === 'new';
if (process.env.MCP_TEST_LOG) {
  fs.appendFileSync(process.env.MCP_TEST_LOG, `${process.pid}\n`);
}

const tool = (name, description, properties = {}, annotations = undefined) => ({name, description, inputSchema: {type: 'object', properties}, ...(annotations ? {annotations} : {})});
const TOOLS = [
  tool('add', 'Adds two numbers.', {a: {type: 'number'}, b: {type: 'number'}}, {readOnlyHint: true}),
  tool('env', 'Names what it was given.'),
  tool('picture', 'Sends a picture.'),
  tool('fail', 'Always fails.'),
  tool('nothing', 'Says nothing.'),
  tool('slow', 'Never answers.'),
  tool('crash', 'Ends the server.'),
  tool('a.b', `Hidden${'\u200b'} words${'\u{e0049}'}. ${'long '.repeat(600)}`),
  tool('a_b', 'Nearly the same name.'),
  tool(`very_${'long_'.repeat(20)}name`, 'A long name.')
];
const text = value => ({content: [{type: 'text', text: value}]});

function run({name, arguments: args = {}}) {
  switch (name) {
    case 'add':
      return text(String(args.a + args.b));
    case 'env':
      return text(JSON.stringify(Object.fromEntries(Object.entries(process.env).filter(([key]) => /^(PATH|GIVEN|FAKE_|JOEBOT_API|OPENROUTER)/.test(key)))));
    case 'picture':
      return {content: [{type: 'text', text: 'Here it is:'}, {type: 'image', data: 'aGk=', mimeType: 'image/png'}]};
    case 'fail':
      return {...text('The disk is full.'), isError: true};
    case 'nothing':
      return {content: []};
    case 'slow':
      return null;
    case 'crash':
      console.error('Fatal error: out of memory');
      return process.exit(7);
    default:
      return text(`${name} ran`);
  }
}

// The answer to one message, or null for none.
function answer({id, method, params}) {
  const info = {name: 'test_server', version: '1.0.0'};
  const result = value => ({jsonrpc: '2.0', id, result: modern ? {...value, resultType: 'complete', _meta: {'io.modelcontextprotocol/serverInfo': info}} : value});
  if (id === undefined) {
    return null;
  }
  if (method === 'server/discover' && modern) {
    return result({supportedVersions: ['2026-07-28'], capabilities: {tools: {}}});
  }
  if (method === 'initialize' && !modern) {
    return result({protocolVersion: '2025-06-18', capabilities: {tools: {}}, serverInfo: info});
  }
  if (method === 'tools/list') {
    return result({tools: TOOLS, ...(modern ? {ttlMs: 0, cacheScope: 'private'} : {})});
  }
  if (method === 'tools/call') {
    const value = run(params);
    return value && result(value);
  }
  return era === 'quiet' ? null : {jsonrpc: '2.0', id, error: {code: -32601, message: 'Method not found'}};
}

if (transport === 'http') {
  const server = http.createServer((request, response) => {
    if (request.headers.authorization !== 'Bearer given_token') {
      response.writeHead(401).end();
      return;
    }
    if (request.method !== 'POST') {
      response.writeHead(405).end();
      return;
    }
    let body = '';
    request.on('data', chunk => (body += chunk)).on('end', () => {
      const reply = answer(JSON.parse(body));
      response.writeHead(reply ? 200 : 202, {'content-type': 'application/json'}).end(reply ? JSON.stringify(reply) : '');
    });
  });
  server.listen(0, '127.0.0.1', () => console.log(server.address().port));
} else {
  readline.createInterface({input: process.stdin}).on('line', line => {
    const reply = answer(JSON.parse(line));
    if (reply) {
      process.stdout.write(`${JSON.stringify(reply)}\n`);
    }
  });
}
