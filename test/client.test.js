import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createBridgeClient } from '../client/index.js';
import { statusView } from '../client/pairing-dialog.js';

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

test('endPairing gives up after endTimeoutMs', async (t) => {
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

test('after endPairing the client does not reconnect until connect', async (t) => {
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
