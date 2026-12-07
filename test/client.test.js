import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocketServer } from 'ws';
import { createBridgeClient } from '../client/index.js';
import { statusView } from '../client/pairing-dialog.js';
import { Status } from '../client/protocol.js';
import { memoryStorage, socketFor } from './helpers.js';

const TestSocket = socketFor('http://localhost:5181');

// Stub bridge: records frames; `script(frame, ws)` replies.
async function stubBridge(script = () => {}) {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await new Promise((r) => wss.on('listening', r));
  const frames = [];
  wss.on('connection', (ws) => {
    ws.on('message', (raw) => {
      const f = JSON.parse(raw.toString());
      frames.push(f);
      script(f, ws);
    });
  });
  const port = wss.address().port;
  const send = (ws, o) => ws.send(JSON.stringify(o));
  return {
    port,
    frames,
    send,
    close: () => {
      for (const c of wss.clients) c.terminate();
      return new Promise((r) => wss.close(r));
    },
  };
}

const tool = {
  name: 'get_notes',
  description: 'd',
  inputSchema: { type: 'object' },
  handler: async () => ({ notes: ['a'] }),
};

function mk(port, extra = {}) {
  return createBridgeClient({
    name: 'Notes',
    tools: [tool],
    port,
    WebSocketImpl: TestSocket,
    storage: memoryStorage(),
    reconnect: false,
    ...extra,
  });
}

function waitFor(cond, ms = 2000) {
  return new Promise((resolve, reject) => {
    const t0 = Date.now();
    const tick = () => {
      if (cond()) return resolve();
      if (Date.now() - t0 > ms) return reject(new Error('waitFor timed out'));
      setTimeout(tick, 5);
    };
    tick();
  });
}

test('connect to a closed port reports not-running', async () => {
  const b = await stubBridge();
  const { port } = b;
  await b.close();
  const c = mk(port);
  assert.equal(await c.connect(), 'not-running');
  assert.equal(c.status, 'not-running');
  c.close();
});

test('hello carries name, tools without handlers and stored token', async () => {
  const b = await stubBridge((f, ws) => {
    if (f.t === 'hello') b.send(ws, { t: 'pair-required', projectId: 'p' });
  });
  const c = mk(b.port, { storage: memoryStorage({ 'tuin:token:Notes': 'tok' }) });
  await c.connect();
  const hello = b.frames.find((f) => f.t === 'hello');
  assert.equal(hello.project.name, 'Notes');
  assert.deepEqual(hello.project.tools[0], {
    name: 'get_notes',
    description: 'd',
    inputSchema: { type: 'object' },
  });
  assert.equal('handler' in hello.project.tools[0], false);
  assert.equal(hello.token, 'tok');
  c.close();
  await b.close();
});

test('hello omits the token when none is stored', async () => {
  const b = await stubBridge((f, ws) => {
    if (f.t === 'hello') b.send(ws, { t: 'pair-required', projectId: 'p' });
  });
  const c = mk(b.port);
  await c.connect();
  assert.equal('token' in b.frames[0], false);
  c.close();
  await b.close();
});

test('pair stores the token and becomes ready', async () => {
  const storage = memoryStorage();
  const b = await stubBridge((f, ws) => {
    if (f.t === 'hello') b.send(ws, { t: 'pair-required', projectId: 'p' });
    if (f.t === 'pair') {
      assert.equal(f.code, '123456');
      b.send(ws, { t: 'paired', projectId: 'p', token: 't1' });
      b.send(ws, { t: 'ready', projectId: 'p', agent: 'claude' });
    }
  });
  const c = mk(b.port, { storage });
  assert.equal(await c.connect(), 'pair-required');
  await c.pair('123456');
  assert.equal(c.status, 'ready');
  assert.equal(storage.getItem('tuin:token:Notes'), 't1');
  c.close();
  await b.close();
});

test('bad code rejects with bad-code', async () => {
  const b = await stubBridge((f, ws) => {
    if (f.t === 'hello') b.send(ws, { t: 'pair-required', projectId: 'p' });
    if (f.t === 'pair') b.send(ws, { t: 'error', error: { code: 'bad-code', message: 'wrong' } });
  });
  const c = mk(b.port);
  await c.connect();
  await assert.rejects(c.pair('000000'), (e) => e.code === 'bad-code' && e.message === 'wrong');
  assert.equal(c.status, 'pair-required');
  c.close();
  await b.close();
});

test('send adds up delta chunks, so onDelta gets the text so far, and resolves done', async () => {
  const b = await stubBridge((f, ws) => {
    if (f.t === 'hello') b.send(ws, { t: 'ready', projectId: 'p', agent: 'claude' });
    if (f.t === 'chat') {
      b.send(ws, { t: 'delta', id: f.id, text: 'a' });
      b.send(ws, { t: 'step', id: f.id, stepId: 's1', tool: 'get_notes', phase: 'start' });
      b.send(ws, { t: 'delta', id: f.id, text: 'b' });
      b.send(ws, { t: 'done', id: f.id, ok: true, text: 'ab' });
    }
  });
  const c = mk(b.port);
  assert.equal(await c.connect(), 'ready');
  const deltas = [];
  const steps = [];
  const p = c.send('hi', { onDelta: (t) => deltas.push(t), onStep: (s) => steps.push(s) });
  assert.equal(typeof p.id, 'string');
  const r = await p;
  assert.deepEqual(deltas, ['a', 'ab']);
  assert.equal(steps.length, 1);
  assert.equal(steps[0].tool, 'get_notes');
  assert.equal(steps[0].stepId, 's1');
  assert.equal(steps[0].phase, 'start');
  assert.equal(r.ok, true);
  assert.equal(r.text, 'ab');
  assert.equal(r.id, p.id);
  c.close();
  await b.close();
});

test('send resolves an agent failure instead of rejecting', async () => {
  const b = await stubBridge((f, ws) => {
    if (f.t === 'hello') b.send(ws, { t: 'ready', projectId: 'p', agent: 'claude' });
    if (f.t === 'chat')
      b.send(ws, { t: 'done', id: f.id, ok: false, error: { code: 'busy', message: 'busy' } });
  });
  const c = mk(b.port);
  await c.connect();
  const r = await c.send('hi');
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'busy');
  c.close();
  await b.close();
});

test('send before ready rejects not-paired', async () => {
  const b = await stubBridge((f, ws) => {
    if (f.t === 'hello') b.send(ws, { t: 'pair-required', projectId: 'p' });
  });
  const c = mk(b.port);
  await c.connect();
  await assert.rejects(c.send('hi'), (e) => e.code === 'not-paired');
  c.close();
  await b.close();
});

test('a socket closing during a turn resolves agent-failed', async () => {
  const b = await stubBridge((f, ws) => {
    if (f.t === 'hello') b.send(ws, { t: 'ready', projectId: 'p', agent: 'claude' });
    if (f.t === 'chat') ws.terminate();
  });
  const c = mk(b.port);
  await c.connect();
  const r = await c.send('hi');
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'agent-failed');
  assert.equal(r.error.message, 'Lost connection to Tuin.');
  c.close();
  await b.close();
});

test('cancel and newConversation send frames', async () => {
  const b = await stubBridge((f, ws) => {
    if (f.t === 'hello') b.send(ws, { t: 'ready', projectId: 'p', agent: 'claude' });
  });
  const c = mk(b.port);
  await c.connect();
  c.cancel('abc');
  c.newConversation();
  await waitFor(() => b.frames.length >= 3);
  assert.deepEqual(b.frames[1], { t: 'cancel', id: 'abc' });
  assert.deepEqual(b.frames[2], { t: 'new-conversation' });
  c.close();
  await b.close();
});

test('client answers tool calls with the handler result, errors and unknown tools', async () => {
  const boom = {
    name: 'boom',
    description: 'x',
    inputSchema: { type: 'object' },
    handler: async () => {
      throw new Error('nope');
    },
  };
  const b = await stubBridge((f, ws) => {
    if (f.t === 'hello') {
      b.send(ws, { t: 'ready', projectId: 'p', agent: 'claude' });
      b.send(ws, { t: 'tool-call', id: 'c1', tool: 'get_notes', args: {} });
      b.send(ws, { t: 'tool-call', id: 'c2', tool: 'boom', args: {} });
      b.send(ws, { t: 'tool-call', id: 'c3', tool: 'missing', args: {} });
    }
  });
  const c = mk(b.port, { tools: [tool, boom] });
  await c.connect();
  await waitFor(() => b.frames.filter((f) => f.t === 'tool-result').length === 3);
  const byId = Object.fromEntries(b.frames.filter((f) => f.t === 'tool-result').map((f) => [f.id, f]));
  assert.deepEqual(byId.c1, { t: 'tool-result', id: 'c1', ok: true, data: { notes: ['a'] } });
  assert.deepEqual(byId.c2, { t: 'tool-result', id: 'c2', ok: false, error: 'nope' });
  assert.deepEqual(byId.c3, { t: 'tool-result', id: 'c3', ok: false, error: 'Unknown tool: missing' });
  c.close();
  await b.close();
});

test('unpaired clears the token and asks to pair', async () => {
  const storage = memoryStorage({ 'tuin:token:Notes': 'tok' });
  const b = await stubBridge((f, ws) => {
    if (f.t === 'hello') {
      b.send(ws, { t: 'ready', projectId: 'p', agent: 'claude' });
      b.send(ws, { t: 'unpaired', projectId: 'p' });
    }
  });
  const c = mk(b.port, { storage });
  await c.connect();
  await waitFor(() => c.status === 'pair-required');
  assert.equal(storage.getItem('tuin:token:Notes'), null);
  c.close();
  await b.close();
});

test('an unsupported-version error stops reconnecting until connect is called again', { timeout: 10_000 }, async () => {
  let hellos = 0;
  const b = await stubBridge((f, ws) => {
    if (f.t !== 'hello') return;
    hellos += 1;
    b.send(ws, { t: 'error', error: { code: 'unsupported-version', message: 'm', hint: 'h' } });
    ws.close();
  });
  const c = mk(b.port, { reconnect: true });
  assert.equal(await c.connect(), 'incompatible');
  await new Promise((r) => setTimeout(r, 2300)); // past the first reconnect delay
  assert.equal(hellos, 1);
  assert.equal(c.status, 'incompatible');
  assert.equal(await c.connect(), 'incompatible');
  assert.equal(hellos, 2);
  c.close();
  await b.close();
});

test('onStatus reports changes and can unsubscribe', async () => {
  const b = await stubBridge((f, ws) => {
    if (f.t === 'hello') b.send(ws, { t: 'ready', projectId: 'p', agent: 'claude' });
  });
  const c = mk(b.port);
  const seen = [];
  const off = c.onStatus((s) => seen.push(s));
  await c.connect();
  assert.ok(seen.includes('ready'));
  off();
  const n = seen.length;
  c.close();
  assert.equal(seen.length, n);
  await b.close();
});

test('statusView maps every status', () => {
  for (const s of Object.values(Status)) {
    const v = statusView(s);
    assert.ok(v.label.length > 0, s);
    assert.ok(['ok', 'warn', 'error', 'muted'].includes(v.tone), s);
  }
  assert.ok(statusView('not-running').label.includes('tuin start'));
  assert.ok(statusView('incompatible').label.includes('npm install -g tuin-cli'));
  assert.equal(statusView('incompatible').tone, 'error');
  assert.equal(statusView('pair-required').showCodeInput, true);
  assert.equal(statusView('ready').tone, 'ok');
  assert.equal(statusView('ready').showCodeInput, false);
});
