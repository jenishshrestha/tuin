import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBridgeClient } from '../client/index.js';
import { projectIdFor } from '../src/registry.js';
import { startTestBridge, memoryStorage, socketFor, codeFor } from './helpers.js';

const ORIGIN_A = 'http://localhost:5181';
const ORIGIN_B = 'http://localhost:5182';

function clientFor(bridge, origin, name, tools) {
  return createBridgeClient({
    name,
    tools,
    port: bridge.port,
    WebSocketImpl: socketFor(origin),
    storage: memoryStorage(),
    reconnect: false,
  });
}

test('two projects run tool turns at once through one bridge', async (t) => {
  const logFile = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lb-e2e-')), 'agent.log');
  const bridge = await startTestBridge({
    env: { FAKE_CLAUDE_LOG: logFile, ANTHROPIC_API_KEY: 'sk-should-not-pass' },
  });
  t.after(() => bridge.close());

  const localTasks = [];
  const notes = clientFor(bridge, ORIGIN_A, 'Notes demo', [
    {
      name: 'get_notes',
      description: 'Returns the notes.',
      inputSchema: { type: 'object', properties: {} },
      handler: async () => ['n1', 'n2'],
    },
  ]);
  const tasks = clientFor(bridge, ORIGIN_B, 'Tasks demo', [
    {
      name: 'add_task',
      description: 'Adds a task to the page.',
      inputSchema: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] },
      handler: async (args) => {
        localTasks.push(args.title);
        return localTasks;
      },
    },
  ]);
  t.after(() => {
    notes.close();
    tasks.close();
  });

  assert.equal(await notes.connect(), 'pair-required');
  assert.equal(await tasks.connect(), 'pair-required');
  // Each page has its own code, shown with its name and origin.
  await notes.pair(codeFor(bridge, ORIGIN_A, 'Notes demo'));
  await tasks.pair(codeFor(bridge, ORIGIN_B, 'Tasks demo'));

  const [n, k] = await Promise.all([
    notes.send('scenario:tool get_notes {}'),
    tasks.send('scenario:tool add_task {"title":"Ship it"}'),
  ]);

  assert.equal(n.ok, true);
  assert.equal(k.ok, true);
  assert.deepEqual(JSON.parse(n.text), ['n1', 'n2']);
  assert.ok(k.text.includes('Ship it'));
  assert.ok(localTasks.includes('Ship it'));

  const lines = fs.readFileSync(logFile, 'utf8').trim().split('\n');
  assert.equal(lines.length, 2);
  for (const line of lines) assert.equal(JSON.parse(line).hasApiKey, false);
});

test('a project with a different origin but the same name is a different project', async (t) => {
  assert.notEqual(projectIdFor(ORIGIN_A, 'Notes demo'), projectIdFor(ORIGIN_B, 'Notes demo'));

  const bridge = await startTestBridge();
  t.after(() => bridge.close());
  const a = clientFor(bridge, ORIGIN_A, 'Notes demo', []);
  const b = clientFor(bridge, ORIGIN_B, 'Notes demo', []);
  t.after(() => {
    a.close();
    b.close();
  });

  assert.equal(await a.connect(), 'pair-required');
  await a.pair(codeFor(bridge, ORIGIN_A, 'Notes demo'));
  assert.equal(a.status, 'ready');
  assert.equal(await b.connect(), 'pair-required');
  assert.notEqual(b.status, 'ready');
});
