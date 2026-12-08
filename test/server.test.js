import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { WebSocket } from 'ws';
import { CODE_TTL_MS } from '../src/pairing.js';
import { Registry, PAIRING_TTL_MS, projectIdFor } from '../src/registry.js';
import { UNPAIRED_PER_ORIGIN, UNPAIRED_TOTAL, PRE_HELLO_PER_ORIGIN, UNPAIRED_MAX_FRAMES, PAIRED_FRAMES_PER_SECOND } from '../src/server.js';
import { startTestBridge, connect, hello, pairPage, codeFor, oldClient } from './helpers.js';

const T0 = Date.UTC(2026, 5, 1);
const A = 'https://a.test';
const B = 'https://b.test';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// A bridge whose clock the test moves. Closed when the test ends.
async function setup(t, opts = {}) {
  const state = { clock: T0 };
  const h = await startTestBridge({ now: () => state.clock, ...opts });
  t.after(() => h.close());
  const conns = [];
  const open = (origin) => {
    const c = connect(h.port, origin);
    conns.push(c);
    return c;
  };
  t.after(() => conns.forEach((c) => c.ws.terminate()));
  const pair = async (origin, name) => {
    const r = await pairPage(h, origin, name);
    conns.push(r.conn);
    return r;
  };
  const registry = new Registry(path.join(h.home, 'projects.json'), { now: () => state.clock });
  return { ...h, state, open, pair, registry };
}

const wrongFor = (h, origin, name) => (codeFor(h.bridge, origin, name) === '000000' ? '000001' : '000000');

// One wrong code on a fresh connection; resolves with the bad-code frame.
async function wrongCode(h, origin, name) {
  const conn = h.open(origin);
  hello(conn, name);
  await conn.next('pair-required');
  conn.send({ t: 'pair', code: wrongFor(h, origin, name) });
  const frame = await conn.next('error');
  await conn.closed;
  return frame;
}

async function fillUnpaired(h, origin, count, name = 'Notes') {
  const conns = [];
  for (let i = 0; i < count; i += 1) {
    const c = h.open(origin);
    hello(c, name);
    conns.push(c);
  }
  await Promise.all(conns.map((c) => c.next('pair-required', 5000)));
  return conns;
}

async function fillTotal(h) {
  const per = 4;
  const conns = [];
  for (let i = 0; i < UNPAIRED_TOTAL / per; i += 1) conns.push(...(await fillUnpaired(h, `https://f${i}.test`, per)));
  return conns;
}

test('origin B pairs while origin A is locked', async (t) => {
  const h = await setup(t);
  for (let i = 0; i < 5; i += 1) await wrongCode(h, A, 'Notes');
  const b = await h.pair(B, 'Notes');
  assert.ok(b.token);
});

test('locked origin gets bad-code with seconds to wait', async (t) => {
  const h = await setup(t);
  for (let i = 0; i < 5; i += 1) await wrongCode(h, A, 'Notes');
  const conn = h.open(A);
  hello(conn, 'Notes');
  await conn.next('pair-required');
  conn.send({ t: 'pair', code: codeFor(h.bridge, A, 'Notes') });
  const { error } = await conn.next('error');
  assert.equal(error.code, 'bad-code');
  assert.match(error.message, /locked for \d+ seconds/);
});

test('a paired page is ready while another origin is locked', async (t) => {
  const h = await setup(t);
  const c = await h.pair('https://c.test', 'Notes');
  for (let i = 0; i < 5; i += 1) await wrongCode(h, A, 'Notes');
  const again = h.open('https://c.test');
  hello(again, 'Notes', { token: c.token });
  await again.next('ready');
});

test('the terminal says pairing is paused', async (t) => {
  const h = await setup(t);
  for (const origin of [A, B]) {
    for (let i = 0; i < 5; i += 1) await wrongCode(h, origin, 'Notes');
    h.state.clock += 31_000;
    for (let i = 0; i < 3; i += 1) await wrongCode(h, origin, 'Notes');
  }
  for (let i = 0; i < 4; i += 1) await wrongCode(h, 'https://c.test', 'Notes');
  assert.ok(h.logs.some((l) => /pairing is paused for \d+ seconds/.test(l)), h.logs.join('\n'));
  const conn = h.open('https://d.test');
  hello(conn, 'Notes');
  await conn.next('pair-required');
  conn.send({ t: 'pair', code: codeFor(h.bridge, 'https://d.test', 'Notes') });
  const { error } = await conn.next('error');
  assert.equal(error.code, 'bad-code');
  assert.match(error.message, /paused/);
});

test('one origin over its unpaired limit is refused, another origin still pairs', async (t) => {
  const h = await setup(t);
  const first = await fillUnpaired(h, A, UNPAIRED_PER_ORIGIN);
  const extra = h.open(A);
  hello(extra, 'Notes');
  const { error } = await extra.next('error');
  assert.equal(error.code, 'busy');
  await extra.closed;
  assert.ok(first.every((c) => c.ws.readyState === WebSocket.OPEN));
  const b = await h.pair(B, 'Notes');
  assert.ok(b.token);
});

test('a page with a valid token is ready while the unpaired limit is full', async (t) => {
  const h = await setup(t);
  const p = await h.pair(A, 'Notes');
  await fillTotal(h);
  const again = h.open(A);
  hello(again, 'Notes', { token: p.token });
  await again.next('ready');
});

test("a paired page's turn runs while the unpaired limit is full", async (t) => {
  const h = await setup(t);
  const p = await h.pair(A, 'Notes');
  await fillTotal(h);
  p.conn.send({ t: 'chat', id: 'c1', text: 'hi' });
  const done = await p.conn.next('done', 5000);
  assert.equal(done.ok, true);
});

test('a connection with no hello is closed after the timeout', async (t) => {
  const h = await setup(t, { helloTimeoutMs: 200 });
  const conn = h.open(A);
  const outcome = await Promise.race([conn.closed.then(() => 'closed'), sleep(1000).then(() => 'open')]);
  assert.equal(outcome, 'closed');
});

test('repeated hellos print one request per code', async (t) => {
  const h = await setup(t);
  for (let i = 0; i < 3; i += 1) {
    const c = h.open(A);
    hello(c, 'Notes');
    await c.next('pair-required');
  }
  const lines = () => h.logs.filter((l) => l.includes('Pairing code for "Notes"'));
  assert.equal(lines().length, 1);
  h.state.clock += CODE_TTL_MS;
  const c = h.open(A);
  hello(c, 'Notes');
  await c.next('pair-required');
  assert.equal(lines().length, 2);
});

test('a 0.1.0 client refused by a limit does not show not-running', async (t) => {
  const h = await setup(t);
  await fillUnpaired(h, A, UNPAIRED_PER_ORIGIN);
  const client = oldClient(h.port, A);
  const seen = [];
  client.onStatus((s) => seen.push(s));
  t.after(() => client.close());
  assert.equal(await client.connect(), 'connecting');
  assert.ok(!seen.includes('not-running'), seen.join(','));
});

test('a paired turn starts within 2 seconds while other pages flood', async (t) => {
  const h = await setup(t);
  const p = await h.pair(A, 'Notes');
  const stop = { done: false };
  const loops = [];
  const flood = async (origin) => {
    while (!stop.done) {
      const c = h.open(origin);
      c.ws.on('open', () => {
        hello(c, 'Flood');
        // As fast as possible until the server closes the socket.
        const pump = () => {
          if (c.ws.readyState !== WebSocket.OPEN) return;
          for (let i = 0; i < 50; i += 1) c.ws.send(JSON.stringify({ t: 'chat', id: 'x', text: 'x' }));
          setImmediate(pump);
        };
        pump();
      });
      await c.closed;
    }
  };
  for (let o = 0; o < 20; o += 1) {
    for (let k = 0; k < UNPAIRED_PER_ORIGIN; k += 1) loops.push(flood(`https://flood${o}.test`));
  }
  t.after(async () => {
    stop.done = true;
    await Promise.allSettled(loops);
  });
  await sleep(500);
  const started = Date.now();
  p.conn.send({ t: 'chat', id: 'c1', text: 'hi' });
  await p.conn.next('delta', 5000);
  assert.ok(Date.now() - started < 2000, `first delta took ${Date.now() - started} ms`);
});

test('two pages asking each get their own line and code', async (t) => {
  const h = await setup(t);
  const a = h.open(A);
  const b = h.open(B);
  hello(a, 'Notes');
  hello(b, 'Tasks');
  await a.next('pair-required');
  await b.next('pair-required');
  const lineA = h.logs.find((l) => l.startsWith(`Pairing code for "Notes" at ${A}: `));
  const lineB = h.logs.find((l) => l.startsWith(`Pairing code for "Tasks" at ${B}: `));
  assert.ok(lineA && lineB, h.logs.join('\n'));
  const pending = h.bridge.pendingRequests();
  assert.equal(pending.length, 2);
  assert.notEqual(pending[0].code, pending[1].code);
  assert.ok(lineA.includes(codeFor(h.bridge, A, 'Notes')));
});

test("another origin or name sending A's code is refused and A's code still works", async (t) => {
  const h = await setup(t);
  const a = h.open(A);
  hello(a, 'Notes');
  await a.next('pair-required');
  const code = codeFor(h.bridge, A, 'Notes');
  for (const [origin, name] of [[B, 'Notes'], [A, 'Other']]) {
    const c = h.open(origin);
    hello(c, name);
    await c.next('pair-required');
    c.send({ t: 'pair', code });
    const { error } = await c.next('error');
    assert.equal(error.code, 'bad-code');
  }
  a.send({ t: 'pair', code });
  await a.next('paired');
});

test('a page unpaired on an open connection is given a code', async (t) => {
  const h = await setup(t);
  const p = await h.pair(A, 'Notes');
  const before = h.logs.filter((l) => l.includes('Pairing code for "Notes"')).length;
  h.registry.remove(p.projectId);
  p.conn.send({ t: 'chat', id: 'c1', text: 'hi' });
  const done = await p.conn.next('done');
  assert.equal(done.error.code, 'not-paired');
  await p.conn.next('unpaired');
  assert.ok(h.bridge.pendingRequests().some((r) => r.projectId === p.projectId));
  assert.equal(h.logs.filter((l) => l.includes('Pairing code for "Notes"')).length, before + 1);
});

test('an expired pairing gets pair-required and a code', async (t) => {
  const h = await setup(t);
  const p = await h.pair(A, 'Notes');
  h.state.clock += PAIRING_TTL_MS + 1;
  const again = h.open(A);
  hello(again, 'Notes', { token: p.token });
  await again.next('pair-required');
  const file = JSON.parse(fs.readFileSync(path.join(h.home, 'projects.json'), 'utf8'));
  assert.equal(file[p.projectId], undefined);
  assert.ok(h.bridge.pendingRequests().some((r) => r.projectId === p.projectId));
});

test('a turn on a lapsed pairing is refused', async (t) => {
  const h = await setup(t);
  const p = await h.pair(A, 'Notes');
  h.state.clock += PAIRING_TTL_MS + 1;
  p.conn.send({ t: 'chat', id: 'c1', text: 'hi' });
  const done = await p.conn.next('done');
  assert.equal(done.error.code, 'not-paired');
  await p.conn.next('unpaired');
});

test('a pairing used within the TTL is ready', async (t) => {
  const h = await setup(t);
  const p = await h.pair(A, 'Notes');
  h.state.clock = T0 + PAIRING_TTL_MS - 3_600_000;
  p.conn.send({ t: 'chat', id: 'c1', text: 'hi' });
  assert.equal((await p.conn.next('done')).ok, true);
  h.state.clock = T0 + PAIRING_TTL_MS + 3_600_000;
  const again = h.open(A);
  hello(again, 'Notes', { token: p.token });
  await again.next('ready');
});

test('hello.end removes the pairing and the token is refused after', async (t) => {
  const h = await setup(t);
  const p = await h.pair(A, 'Notes');
  const end = h.open(A);
  hello(end, 'Notes', { token: p.token, end: true });
  await end.next('unpaired');
  await end.closed;
  const again = h.open(A);
  hello(again, 'Notes', { token: p.token });
  await again.next('pair-required');
});

test('hello.end with a wrong token or another name removes nothing', async (t) => {
  const h = await setup(t);
  const p = await h.pair(A, 'Notes');
  for (const [name, token] of [['Notes', 'not-the-token'], ['Other', p.token]]) {
    const end = h.open(A);
    hello(end, name, { token, end: true });
    await end.next('unpaired');
  }
  const again = h.open(A);
  hello(again, 'Notes', { token: p.token });
  await again.next('ready');
});

test('hello.end prints no pairing request', async (t) => {
  const h = await setup(t);
  const p = await h.pair(A, 'Notes');
  const count = () => h.logs.filter((l) => l.includes('Pairing request')).length;
  const before = count();
  const end = h.open(A);
  hello(end, 'Notes', { token: p.token, end: true });
  await end.next('unpaired');
  await end.closed;
  assert.equal(count(), before);
  assert.ok(!h.bridge.pendingRequests().some((r) => r.projectId === p.projectId));
});

test("after one tab ends the pairing, a 0.1.0 tab's next turn ends with not-paired", async (t) => {
  const h = await setup(t);
  const storage = new Map();
  const client = oldClient(h.port, A, storage);
  t.after(() => client.close());
  assert.equal(await client.connect(), 'pair-required');
  await client.pair(codeFor(h.bridge, A, 'Notes'));
  assert.equal(client.status, 'ready');
  const end = h.open(A);
  hello(end, 'Notes', { token: storage.get('tuin:token:Notes'), end: true });
  await end.next('unpaired');
  const result = await client.send('hi');
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'not-paired');
  for (let i = 0; i < 20 && client.status !== 'pair-required'; i += 1) await sleep(50);
  assert.equal(client.status, 'pair-required');
});

test('ending a pairing cancels its running turn with not-paired', async (t) => {
  const h = await setup(t);
  const p = await h.pair(A, 'Notes');
  p.conn.send({ t: 'chat', id: 'c1', text: 'wait:3000' });
  await p.conn.next('delta');
  const end = h.open(A);
  hello(end, 'Notes', { token: p.token, end: true });
  const done = await p.conn.next('done', 1000);
  assert.equal(done.error.code, 'not-paired');
});

test('a turn with a replaced token gets not-paired and no unpaired frame', async (t) => {
  const h = await setup(t);
  const one = await h.pair(A, 'Notes');
  const two = await h.pair(A, 'Notes');
  assert.notEqual(one.token, two.token);
  one.conn.send({ t: 'chat', id: 'c1', text: 'hi' });
  const done = await one.conn.next('done');
  assert.equal(done.error.code, 'not-paired');
  await sleep(300);
  assert.ok(!one.conn.frames.some((f) => f.t === 'unpaired'));
});

test('pairing one tab pairs the other waiting tabs of the app', async (t) => {
  const h = await setup(t);
  const one = h.open(A);
  const two = h.open(A);
  hello(one, 'Notes');
  hello(two, 'Notes');
  await one.next('pair-required');
  await two.next('pair-required');
  one.send({ t: 'pair', code: codeFor(h.bridge, A, 'Notes') });
  const first = await one.next('paired');
  const second = await two.next('paired');
  assert.equal(second.token, first.token);
  await two.next('ready');
});

test('an unpaired connection is closed after its frame budget', async (t) => {
  const h = await setup(t);
  const conn = h.open(A);
  hello(conn, 'Notes');
  await conn.next('pair-required');
  for (let i = 0; i < UNPAIRED_MAX_FRAMES; i += 1) conn.send({ t: 'new-conversation' });
  await conn.closed;
  assert.ok(conn.frames.some((f) => f.t === 'error' && f.error.code === 'busy'));
});

test('a paired connection is closed when it sends past its frame budget', async (t) => {
  const h = await setup(t);
  const p = await h.pair(A, 'Notes');
  for (let i = 0; i < PAIRED_FRAMES_PER_SECOND * 3; i += 1) p.conn.send({ t: 'new-conversation' });
  await p.conn.closed;
  assert.ok(p.conn.frames.some((f) => f.t === 'error' && f.error.code === 'busy'));
});

const noteLines = (h) => h.logs.filter((l) => l.includes('Pairing code for "Notes"'));

test('an expired code is not renewed until the page asks again', async (t) => {
  const h = await setup(t, { codeCheckMs: 50 });
  const c = h.open(A);
  hello(c, 'Notes');
  await c.next('pair-required');
  const first = codeFor(h.bridge, A, 'Notes');
  assert.equal(noteLines(h).length, 1);
  h.state.clock += CODE_TTL_MS;
  await sleep(300);
  assert.equal(noteLines(h).length, 1);
  assert.deepEqual(h.bridge.pendingRequests(), []);
  const again = h.open(A);
  hello(again, 'Notes');
  await again.next('pair-required');
  assert.equal(noteLines(h).length, 2);
  assert.notEqual(codeFor(h.bridge, A, 'Notes'), first);
});

test('renewCodes gives a waiting page a fresh code without printing', async (t) => {
  const h = await setup(t);
  const c = h.open(A);
  hello(c, 'Notes');
  await c.next('pair-required');
  const first = codeFor(h.bridge, A, 'Notes');
  const printed = h.logs.length;
  h.state.clock += CODE_TTL_MS;
  h.bridge.renewCodes();
  const pending = h.bridge.pendingRequests();
  assert.equal(pending.length, 1);
  assert.notEqual(pending[0].code, first);
  assert.equal(h.logs.length, printed);
  assert.equal(noteLines(h).length, 1);
});

test('renewCodes keeps a live code', async (t) => {
  const h = await setup(t);
  const c = h.open(A);
  hello(c, 'Notes');
  await c.next('pair-required');
  const first = codeFor(h.bridge, A, 'Notes');
  h.bridge.renewCodes();
  assert.equal(codeFor(h.bridge, A, 'Notes'), first);
});

test('every turn on a tab with a replaced token ends with not-paired, 0.1.0 client too', async (t) => {
  const h = await setup(t);
  const one = await h.pair(A, 'Notes');
  await h.pair(A, 'Notes');
  for (const id of ['c1', 'c2']) {
    one.conn.send({ t: 'chat', id, text: 'hi' });
    const done = await one.conn.next('done');
    assert.equal(done.id, id);
    assert.equal(done.error.code, 'not-paired');
  }
  const storage = new Map();
  const client = oldClient(h.port, A, storage);
  t.after(() => client.close());
  assert.equal(await client.connect(), 'pair-required');
  await client.pair(codeFor(h.bridge, A, 'Notes'));
  await h.pair(A, 'Notes');
  for (let i = 0; i < 2; i += 1) {
    const result = await Promise.race([client.send('hi'), sleep(2000).then(() => 'hung')]);
    assert.notEqual(result, 'hung', `turn ${i + 1} never settled`);
    assert.equal(result.error.code, 'not-paired');
  }
});

test('an end hello with a wrong token keeps the conversation', async (t) => {
  const h = await setup(t);
  const p = await h.pair(A, 'Notes');
  p.conn.send({ t: 'chat', id: 'c1', text: 'hi' });
  await p.conn.next('done');
  const end = h.open(A);
  hello(end, 'Notes', { token: 'not-the-token', end: true });
  await end.next('unpaired');
  p.conn.send({ t: 'chat', id: 'c2', text: 'resumed?' });
  const done = await p.conn.next('done');
  assert.equal(done.text, 'resumed: true');
});

const refusalLines = (h) => h.logs.filter((l) => l.includes('turned away'));

test('pages refused at the unpaired limit are logged, at most once a minute', async (t) => {
  const h = await setup(t);
  await fillUnpaired(h, A, UNPAIRED_PER_ORIGIN);
  const refuse = async () => {
    const extra = h.open(A);
    hello(extra, 'Notes');
    await extra.next('error');
    await extra.closed;
  };
  await refuse();
  assert.equal(refusalLines(h).length, 1, h.logs.join('\n'));
  assert.match(refusalLines(h)[0], /Tuin turned away 1 page at its connection limits in the last minute\. If you do not recognise them, close pages you did not open\./);
  await refuse();
  assert.equal(refusalLines(h).length, 1);
  h.state.clock += 60_000;
  await refuse();
  assert.equal(refusalLines(h).length, 2);
  assert.match(refusalLines(h)[1], /turned away 2 pages at/);
});

test('pages refused at the pre-hello limit are logged', async (t) => {
  const h = await setup(t);
  const open = Array.from({ length: PRE_HELLO_PER_ORIGIN }, () => h.open(A));
  await Promise.all(open.map((c) => c.opened));
  const extra = h.open(A);
  await extra.next('error');
  assert.equal(refusalLines(h).length, 1, h.logs.join('\n'));
});

test('when a code expires, another app on the origin is offered the slot first', async (t) => {
  const h = await setup(t);
  const one = h.open(A);
  const two = h.open(A);
  hello(one, 'Notes');
  hello(two, 'Tasks');
  await one.next('pair-required');
  await two.next('pair-required');
  const ids = () => h.bridge.pendingRequests().map((r) => r.projectId);
  assert.deepEqual(ids(), [projectIdFor(A, 'Notes')]);
  h.state.clock += CODE_TTL_MS;
  h.bridge.renewCodes();
  assert.deepEqual(ids(), [projectIdFor(A, 'Tasks')]);
  h.state.clock += CODE_TTL_MS;
  h.bridge.renewCodes();
  assert.deepEqual(ids(), [projectIdFor(A, 'Notes')]);
});

test('a hello after a code expires hands the slot to the waiting app', async (t) => {
  const h = await setup(t);
  const one = h.open(A);
  const two = h.open(A);
  hello(one, 'Notes');
  hello(two, 'Tasks');
  await one.next('pair-required');
  await two.next('pair-required');
  h.state.clock += CODE_TTL_MS;
  const again = h.open(A);
  hello(again, 'Notes');
  await again.next('pair-required');
  assert.deepEqual(h.bridge.pendingRequests().map((r) => r.projectId), [projectIdFor(A, 'Tasks')]);
});
