import * as nodeTest from 'node:test';
import assert from 'node:assert/strict';
import { WebSocketServer } from 'ws';
import { createBridgeClient } from '../client/index.js';
import { statusView } from '../client/pairing-dialog.js';
import { Status } from '../client/protocol.js';
import { memoryStorage, socketFor } from './helpers.js';

const { test } = nodeTest;
// t.mock.timers.enable({ apis }) arrived in Node 20.11 and 21.2. Node 18.19+ has mock.timers too, but
// its enable() takes a plain array, so checking that mock.timers exists is not enough: check the version.
const [nodeMajor, nodeMinor] = process.versions.node.split('.').map(Number);
const HAS_MOCK_TIMER_OPTIONS = nodeMajor > 21 || (nodeMajor === 21 && nodeMinor >= 2) || (nodeMajor === 20 && nodeMinor >= 11);
const NEEDS_MOCK_TIMERS = HAS_MOCK_TIMER_OPTIONS ? false : 't.mock.timers.enable({ apis }) needs Node 20.11 or newer';

class FakeSocket {
  static instances = [];
  constructor() {
    this.readyState = 0;
    this.sent = [];
    this.closed = false;
    FakeSocket.instances.push(this);
  }
  send(data) {
    this.sent.push(JSON.parse(data));
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
  }
  receive(frame) {
    this.onmessage?.({ data: JSON.stringify(frame) });
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.readyState = 3;
    queueMicrotask(() => this.onclose?.());
  }
}

function makeStorage(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {
    m,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

function setup(initial = {}, opts = {}) {
  FakeSocket.instances = [];
  const storage = makeStorage(initial);
  const client = createBridgeClient({
    name: 'App',
    WebSocketImpl: FakeSocket,
    storage,
    ...opts,
  });
  return { client, storage, socks: FakeSocket.instances };
}

// connects with a stored token and reaches ready
async function ready(env) {
  const p = env.client.connect();
  env.socks[0].open();
  env.socks[0].receive({ t: 'ready' });
  await p;
  return env.socks[0];
}

const tick = () => new Promise((r) => setImmediate(r));

test('endPairing ends, forgets the token and resolves ended', async () => {
  const env = setup({ 'tuin:token:App': 't1' });
  const s0 = await ready(env);
  const p = env.client.endPairing();
  assert.equal(s0.closed, true);
  assert.equal(env.socks.length, 2);
  const s1 = env.socks[1];
  s1.open();
  assert.equal(s1.sent[0].t, 'hello');
  assert.equal(s1.sent[0].token, 't1');
  assert.equal(s1.sent[0].end, true);
  s1.receive({ t: 'unpaired' });
  assert.deepEqual(await p, { ended: true });
  assert.equal(env.storage.m.has('tuin:token:App'), false);
  assert.equal(env.storage.m.has('tuin:end:App'), false);
  assert.equal(env.client.status, 'disconnected');
  assert.equal(s1.closed, true);
});

test('a second endPairing while one runs returns the same promise', async () => {
  const env = setup({ 'tuin:token:App': 't1' });
  await ready(env);
  const a = env.client.endPairing();
  const b = env.client.endPairing();
  assert.equal(a, b);
  assert.equal(env.socks.length, 2);
  env.socks[1].open();
  env.socks[1].receive({ t: 'unpaired' });
  await a;
});

test('a turn in flight when the pairing ends resolves not-paired', async () => {
  const env = setup({ 'tuin:token:App': 't1' });
  await ready(env);
  const turn = env.client.send('hi');
  const end = env.client.endPairing();
  const r = await turn;
  assert.equal(r.ok, false);
  assert.equal(r.error.code, 'not-paired');
  env.socks[1].open();
  env.socks[1].receive({ t: 'unpaired' });
  await end;
});

test('endPairing with Tuin unreachable keeps the token and resolves not ended', async () => {
  const env = setup({ 'tuin:token:App': 't1' });
  await ready(env);
  const p = env.client.endPairing();
  env.socks[1].close();
  assert.deepEqual(await p, { ended: false, reason: 'unreachable' });
  assert.equal(env.storage.m.get('tuin:token:App'), 't1');
  assert.equal(env.storage.m.get('tuin:end:App'), '1');
  assert.equal(env.client.status, 'disconnected');
});

test('endPairing gives up after endTimeoutMs', { skip: NEEDS_MOCK_TIMERS }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const env = setup({ 'tuin:token:App': 't1' }, { endTimeoutMs: 50 });
  await ready(env);
  const p = env.client.endPairing();
  env.socks[1].open();
  t.mock.timers.tick(50);
  assert.deepEqual(await p, { ended: false, reason: 'unreachable' });
  assert.equal(env.storage.m.get('tuin:end:App'), '1');
  assert.equal(env.socks[1].closed, true);
});

test('endPairing when the socket cannot be created keeps the token and can be retried', async () => {
  FakeSocket.instances = [];
  const storage = makeStorage({ 'tuin:token:App': 't1' });
  let fail = true;
  const client = createBridgeClient({
    name: 'App',
    storage,
    WebSocketImpl: function Sock() {
      if (fail) throw new Error('blocked');
      return new FakeSocket();
    },
  });
  assert.deepEqual(await client.endPairing(), { ended: false, reason: 'unreachable' });
  assert.equal(storage.m.get('tuin:token:App'), 't1');
  fail = false;
  const again = client.endPairing();
  assert.equal(FakeSocket.instances.length, 1);
  FakeSocket.instances[0].open();
  FakeSocket.instances[0].receive({ t: 'unpaired' });
  assert.deepEqual(await again, { ended: true });
});

test('an old Tuin that answers ready', async () => {
  const env = setup({ 'tuin:token:App': 't1' });
  await ready(env);
  const p = env.client.endPairing();
  env.socks[1].open();
  env.socks[1].receive({ t: 'ready' });
  assert.deepEqual(await p, { ended: false, reason: 'unsupported' });
  assert.equal(env.storage.m.has('tuin:token:App'), false);
  assert.equal(env.storage.m.has('tuin:end:App'), false);
});

test('an old Tuin that answers pair-required', async () => {
  const env = setup({ 'tuin:token:App': 't1' });
  await ready(env);
  const p = env.client.endPairing();
  env.socks[1].open();
  env.socks[1].receive({ t: 'pair-required' });
  assert.deepEqual(await p, { ended: true });
  assert.equal(env.storage.m.has('tuin:token:App'), false);
  assert.equal(env.storage.m.has('tuin:end:App'), false);
});

test('with no stored token endPairing resolves ended without connecting', async () => {
  const env = setup();
  assert.deepEqual(await env.client.endPairing(), { ended: true });
  assert.equal(env.socks.length, 0);
  assert.equal(env.client.status, 'disconnected');
});

test('after endPairing the client does not reconnect until connect', { skip: NEEDS_MOCK_TIMERS }, async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const env = setup({ 'tuin:token:App': 't1' });
  await ready(env);
  const p = env.client.endPairing();
  env.socks[1].open();
  env.socks[1].receive({ t: 'unpaired' });
  await p;
  const count = env.socks.length;
  t.mock.timers.tick(120_000);
  await tick();
  assert.equal(env.socks.length, count);
  env.client.connect();
  assert.equal(env.socks.length, count + 1);
  const s = env.socks[count];
  s.open();
  assert.equal('token' in s.sent[0], false);
  assert.equal('end' in s.sent[0], false);
});

test('connect after an unreachable end finishes the end first', async () => {
  const env = setup({ 'tuin:token:App': 't1', 'tuin:end:App': '1' });
  const p = env.client.connect();
  const s0 = env.socks[0];
  s0.open();
  assert.equal(s0.sent[0].end, true);
  assert.equal(s0.sent[0].token, 't1');
  s0.receive({ t: 'unpaired' });
  assert.equal(env.socks.length, 2);
  const s1 = env.socks[1];
  s1.open();
  assert.equal('token' in s1.sent[0], false);
  assert.equal('end' in s1.sent[0], false);
  s1.receive({ t: 'pair-required' });
  assert.equal(await p, 'pair-required');
  assert.equal(env.storage.m.has('tuin:token:App'), false);
  assert.equal(env.storage.m.has('tuin:end:App'), false);
});

test('unpaired does not remove a token it did not send', async () => {
  const env = setup({ 'tuin:token:App': 't1' });
  const s = await ready(env);
  env.storage.setItem('tuin:token:App', 't2');
  s.receive({ t: 'unpaired' });
  assert.equal(env.storage.m.get('tuin:token:App'), 't2');
  assert.equal(env.client.status, 'pair-required');
});

test('unpaired removes the token this connection sent', async () => {
  const env = setup({ 'tuin:token:App': 't1' });
  const s = await ready(env);
  s.receive({ t: 'unpaired' });
  assert.equal(env.storage.m.has('tuin:token:App'), false);
  assert.equal(env.client.status, 'pair-required');
});

test('unpaired removes a token issued on this connection', async () => {
  const env = setup();
  const connecting = env.client.connect();
  const sock = env.socks[0];
  sock.open();
  sock.receive({ t: 'pair-required' });
  await connecting;
  const pairing = env.client.pair('123456');
  sock.receive({ t: 'paired', token: 't9' });
  sock.receive({ t: 'ready' });
  await pairing;
  assert.equal(env.storage.m.get('tuin:token:App'), 't9');
  sock.receive({ t: 'unpaired' });
  assert.equal(env.storage.m.has('tuin:token:App'), false);
});

test('the dialog shows disconnected without a code box', () => {
  assert.deepEqual(statusView('disconnected'), {
    label: 'Disconnected from Tuin.',
    showCodeInput: false,
    tone: 'muted',
  });
});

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
