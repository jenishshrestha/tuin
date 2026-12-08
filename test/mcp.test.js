import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleMcpMessage, SUPPORTED_PROTOCOL_VERSIONS } from '../src/mcp.js';

const tools = [{ name: 'get_notes', description: 'Read notes', inputSchema: { type: 'object' } }];
const rpc = (method, params, id = 1) => ({ jsonrpc: '2.0', id, method, params });

test('initialize echoes a supported version and names the server', async () => {
  const r = await handleMcpMessage(rpc('initialize', { protocolVersion: '2025-03-26' }), { tools, callTool: async () => ({}) });
  assert.equal(r.result.protocolVersion, '2025-03-26');
  assert.equal(r.result.serverInfo.name, 'tuin');
  assert.deepEqual(r.result.capabilities, { tools: { listChanged: false } });
});

test('initialize with an unknown version answers the newest supported', async () => {
  const r = await handleMcpMessage(rpc('initialize', { protocolVersion: '1999-01-01' }), { tools, callTool: async () => ({}) });
  assert.equal(r.result.protocolVersion, SUPPORTED_PROTOCOL_VERSIONS[0]);
});

test('notifications get no reply', async () => {
  const r = await handleMcpMessage({ jsonrpc: '2.0', method: 'notifications/initialized' }, { tools, callTool: async () => ({}) });
  assert.equal(r, null);
});

test('tools/list returns only the given tools', async () => {
  const r = await handleMcpMessage(rpc('tools/list'), { tools, callTool: async () => ({}) });
  assert.deepEqual(r.result.tools, [{ name: 'get_notes', description: 'Read notes', inputSchema: { type: 'object' } }]);
});

test('tools/call routes to callTool and returns JSON text', async () => {
  const calls = [];
  const callTool = async (name, args) => { calls.push([name, args]); return { ok: true, data: { notes: ['a'] } }; };
  const r = await handleMcpMessage(rpc('tools/call', { name: 'get_notes', arguments: { q: 1 } }), { tools, callTool });
  assert.deepEqual(calls, [['get_notes', { q: 1 }]]);
  assert.equal(r.result.isError, false);
  assert.deepEqual(JSON.parse(r.result.content[0].text), { notes: ['a'] });
});

test('unknown tool is a tool error and never calls callTool', async () => {
  let called = false;
  const r = await handleMcpMessage(rpc('tools/call', { name: 'other_project_tool', arguments: {} }), {
    tools, callTool: async () => { called = true; return { ok: true }; },
  });
  assert.equal(called, false);
  assert.equal(r.result.isError, true);
  assert.match(r.result.content[0].text, /Unknown tool/);
});

test('a failed or throwing tool becomes isError', async () => {
  const failed = await handleMcpMessage(rpc('tools/call', { name: 'get_notes' }), { tools, callTool: async () => ({ ok: false, error: 'nope' }) });
  assert.equal(failed.result.isError, true);
  assert.equal(failed.result.content[0].text, 'nope');
  const threw = await handleMcpMessage(rpc('tools/call', { name: 'get_notes' }), { tools, callTool: async () => { throw new Error('tab closed'); } });
  assert.equal(threw.result.isError, true);
  assert.equal(threw.result.content[0].text, 'tab closed');
});

test('non-object arguments are a tool error and never reach the page', async () => {
  let called = false;
  const callTool = async () => { called = true; return { ok: true }; };
  for (const args of [['a'], 'text', 3, null]) {
    const r = await handleMcpMessage(rpc('tools/call', { name: 'get_notes', arguments: args }), { tools, callTool });
    assert.equal(r.result.isError, true, JSON.stringify(args));
  }
  assert.equal(called, false);
});

test('a non-string tool error is sent as JSON, not "[object Object]"', async () => {
  const r = await handleMcpMessage(rpc('tools/call', { name: 'get_notes' }), {
    tools, callTool: async () => ({ ok: false, error: { reason: 'gone' } }),
  });
  assert.equal(r.result.content[0].text, '{"reason":"gone"}');
});

test('unknown method and invalid request are JSON-RPC errors', async () => {
  const r = await handleMcpMessage(rpc('sampling/createMessage'), { tools, callTool: async () => ({}) });
  assert.equal(r.error.code, -32601);
  const bad = await handleMcpMessage({ id: 3 }, { tools, callTool: async () => ({}) });
  assert.equal(bad.error.code, -32600);
});
