import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PairingGate,
  RequestAnnouncer,
  CODE_TTL_MS,
  LOCK_BASE_MS,
  LOCK_MAX_MS,
  ORIGIN_WRONG_PER_HOUR,
  GLOBAL_WRONG_PER_HOUR,
} from '../src/pairing.js';

const HOUR = 3_600_000;
const A = 'https://a.test';
const B = 'https://b.test';
const wrong = (c) => (c === '000000' ? '000001' : '000000');

function setup() {
  const state = { clock: 1_000_000, locks: [], pauses: [] };
  const gate = new PairingGate({
    now: () => state.clock,
    onLock: (origin, ms) => state.locks.push([origin, ms]),
    onPause: (ms) => state.pauses.push(ms),
  });
  return { state, gate };
}

// Five wrong codes from one origin, which locks it.
function lockOrigin(gate, projectId, origin) {
  const { code } = gate.codeFor(projectId, { origin, name: 'App' });
  let last;
  for (let i = 0; i < 5; i += 1) last = gate.verify(projectId, origin, wrong(code));
  return { code, last };
}

test('codeFor is fresh once per code', () => {
  const { state, gate } = setup();
  const first = gate.codeFor('p1', { origin: A, name: 'One' });
  assert.equal(first.fresh, true);
  assert.match(first.code, /^\d{6}$/);
  const second = gate.codeFor('p1', { origin: A, name: 'One' });
  assert.equal(second.fresh, false);
  assert.equal(second.code, first.code);
  state.clock += CODE_TTL_MS;
  const third = gate.codeFor('p1', { origin: A, name: 'One' });
  assert.equal(third.fresh, true);
  assert.equal(third.expiresAt, state.clock + CODE_TTL_MS);
});

test('one origin has one live code', () => {
  const { gate } = setup();
  assert.ok(gate.codeFor('p1', { origin: A, name: 'One' }));
  assert.equal(gate.codeFor('p2', { origin: A, name: 'Two' }), null);
  gate.release('p1');
  assert.ok(gate.codeFor('p2', { origin: A, name: 'Two' }));
});

test('an expired slot goes to the app that has not held it, then rotates back', () => {
  const { state, gate } = setup();
  assert.ok(gate.codeFor('p1', { origin: A, name: 'One' }));
  assert.equal(gate.codeFor('p2', { origin: A, name: 'Two' }), null);
  state.clock += CODE_TTL_MS;
  assert.equal(gate.codeFor('p1', { origin: A, name: 'One' }), null);
  assert.ok(gate.codeFor('p2', { origin: A, name: 'Two' }));
  state.clock += CODE_TTL_MS;
  assert.ok(gate.codeFor('p1', { origin: A, name: 'One' }));
});

test('an app that stopped waiting does not hold the slot back', () => {
  const waiting = new Set(['p1', 'p2']);
  const gate = new PairingGate({ now: () => 0, isWaiting: (id) => waiting.has(id) });
  gate.codeFor('p1', { origin: A, name: 'One' });
  assert.equal(gate.codeFor('p2', { origin: A, name: 'Two' }), null);
  gate.release('p1');
  waiting.delete('p2');
  assert.ok(gate.codeFor('p1', { origin: A, name: 'One' }));
});

test('a code works only for its own app', () => {
  const { gate } = setup();
  const { code } = gate.codeFor('p1', { origin: A, name: 'One' });
  assert.equal(gate.verify('p2', A, code).reason, 'no-code');
  assert.equal(gate.verify('p1', B, code).reason, 'no-code');
  assert.equal(gate.verify('p1', A, code).ok, true);
});

test('a code works once', () => {
  const { gate } = setup();
  const { code } = gate.codeFor('p1', { origin: A, name: 'One' });
  assert.equal(gate.verify('p1', A, code).ok, true);
  assert.equal(gate.verify('p1', A, code).reason, 'no-code');
});

test('a code expires after CODE_TTL_MS', () => {
  const { state, gate } = setup();
  const { code } = gate.codeFor('p1', { origin: A, name: 'One' });
  state.clock += CODE_TTL_MS;
  assert.deepEqual(gate.expire(), ['p1']);
  assert.equal(gate.verify('p1', A, code).reason, 'no-code');
});

test('verify refuses a code that is not six digits', () => {
  for (const bad of [undefined, 123456, '12345', '1234567', 'abcdef', null]) {
    const { gate } = setup();
    gate.codeFor('p1', { origin: A, name: 'One' });
    assert.equal(gate.verify('p1', A, bad).reason, 'wrong');
  }
});

test('five wrong codes lock the origin', () => {
  const { state, gate } = setup();
  const { code } = gate.codeFor('p1', { origin: A, name: 'One' });
  for (let i = 0; i < 4; i += 1) {
    const r = gate.verify('p1', A, wrong(code));
    assert.equal(r.reason, 'wrong');
    assert.equal(r.retryInMs, 0);
  }
  const fifth = gate.verify('p1', A, wrong(code));
  assert.equal(fifth.retryInMs, LOCK_BASE_MS);
  assert.deepEqual(state.locks, [[A, LOCK_BASE_MS]]);
  const locked = gate.verify('p1', A, code);
  assert.equal(locked.ok, false);
  assert.equal(locked.reason, 'locked');
  assert.ok(locked.retryInMs > 0);
});

test('a locked origin does not stop another origin', () => {
  const { gate } = setup();
  lockOrigin(gate, 'p1', A);
  const b = gate.codeFor('p2', { origin: B, name: 'Other' });
  assert.equal(gate.verify('p2', B, b.code).ok, true);
});

test('another origin\'s lock or pairing does not change a code', () => {
  const { gate } = setup();
  const b = gate.codeFor('pb', { origin: B, name: 'Other' });
  lockOrigin(gate, 'pa', A);
  const c = gate.codeFor('pc', { origin: 'https://c.test', name: 'Third' });
  assert.equal(gate.verify('pc', 'https://c.test', c.code).ok, true);
  const again = gate.codeFor('pb', { origin: B, name: 'Other' });
  assert.equal(again.code, b.code);
  assert.equal(again.fresh, false);
});

test('a wrong guess leaves the code valid until it is used', () => {
  const { gate } = setup();
  const { code } = gate.codeFor('p1', { origin: A, name: 'One' });
  gate.verify('p1', A, wrong(code));
  assert.equal(gate.codeFor('p1', { origin: A, name: 'One' }).code, code);
  assert.equal(gate.verify('p1', A, code).ok, true);
});

test('the hourly limit locks an origin that keeps guessing', () => {
  const { state, gate } = setup();
  const t0 = state.clock;
  const { code } = lockOrigin(gate, 'p1', A);
  state.clock += LOCK_BASE_MS + 1;
  const before = state.locks.length;
  gate.verify('p1', A, wrong(code));
  gate.verify('p1', A, wrong(code));
  assert.equal(state.locks.length, before);
  const eighth = gate.verify('p1', A, wrong(code));
  assert.equal(eighth.reason, 'wrong');
  assert.deepEqual(state.locks.at(-1), [A, t0 + HOUR - state.clock]);
  assert.equal(gate.verify('p1', A, code).reason, 'locked');
});

test('one origin alone never reaches the pause', () => {
  const { state, gate } = setup();
  const start = state.clock;
  const perHour = [0, 0, 0];
  while (state.clock < start + 2 * HOUR) {
    const { code } = gate.codeFor('p1', { origin: A, name: 'One' });
    const r = gate.verify('p1', A, wrong(code));
    if (r.reason === 'wrong') perHour[Math.floor((state.clock - start) / HOUR)] += 1;
    state.clock += r.retryInMs > 0 ? r.retryInMs : 1000;
  }
  assert.equal(state.pauses.length, 0);
  assert.ok(perHour[0] > 0);
  for (const n of perHour) assert.ok(n <= ORIGIN_WRONG_PER_HOUR, `${n} wrong in an hour`);
});

test('wrong codes from three origins pause pairing', () => {
  const { state, gate } = setup();
  for (const [i, origin] of ['https://x.test', 'https://y.test', 'https://z.test'].entries()) {
    const projectId = `p${i}`;
    const { code } = gate.codeFor(projectId, { origin, name: 'App' });
    for (let n = 0; n < ORIGIN_WRONG_PER_HOUR; n += 1) {
      const r = gate.verify(projectId, origin, wrong(code));
      if (n < ORIGIN_WRONG_PER_HOUR - 1 && r.retryInMs > 0 && state.pauses.length === 0) {
        state.clock += r.retryInMs;
      }
    }
  }
  assert.equal(state.pauses.length, 1);
  assert.ok(GLOBAL_WRONG_PER_HOUR <= 3 * ORIGIN_WRONG_PER_HOUR);
  const d = gate.codeFor('pd', { origin: 'https://d.test', name: 'Fourth' });
  const paused = gate.verify('pd', 'https://d.test', d.code);
  assert.equal(paused.ok, false);
  assert.equal(paused.reason, 'paused');
  assert.ok(paused.retryInMs > 0);
  state.clock += paused.retryInMs;
  const again = gate.codeFor('pd', { origin: 'https://d.test', name: 'Fourth' });
  assert.equal(gate.verify('pd', 'https://d.test', again.code).ok, true);
});

test('a new gate has no locks', () => {
  const { gate } = setup();
  const { code } = lockOrigin(gate, 'p1', A);
  assert.equal(gate.verify('p1', A, code).reason, 'locked');
  const fresh = new PairingGate();
  const next = fresh.codeFor('p1', { origin: A, name: 'App' });
  assert.equal(fresh.verify('p1', A, next.code).ok, true);
});

test('expire forgets origins with no lock and no recent wrong codes', () => {
  const { state, gate } = setup();
  const { code } = gate.codeFor('p1', { origin: A, name: 'One' });
  gate.verify('p1', A, wrong(code));
  assert.equal(gate.origins.size, 1);
  state.clock += HOUR + CODE_TTL_MS;
  gate.expire();
  assert.equal(gate.origins.size, 0);
});

test('pending lists live codes, oldest first', () => {
  const { state, gate } = setup();
  const a = gate.codeFor('p1', { origin: A, name: 'One' });
  state.clock += 1000;
  const b = gate.codeFor('p2', { origin: B, name: 'Two' });
  assert.deepEqual(gate.pending(), [
    { projectId: 'p1', origin: A, name: 'One', code: a.code, expiresAt: a.expiresAt },
    { projectId: 'p2', origin: B, name: 'Two', code: b.code, expiresAt: b.expiresAt },
  ]);
  state.clock += CODE_TTL_MS - 1000;
  assert.deepEqual(gate.pending().map((p) => p.projectId), ['p2']);
});

test('the announcer holds back past the limit and reports the count', () => {
  let clock = 5_000_000;
  const out = [];
  const announcer = new RequestAnnouncer({ log: (l) => out.push(l), now: () => clock, perMinute: 2 });
  assert.deepEqual([1, 2, 3].map(() => announcer.announce(['x'])), [true, true, false]);
  announcer.flush();
  const summary = '1 more pairing request was held back. Press Enter in this terminal to list every pending code.';
  assert.deepEqual(out, ['x', 'x', summary]);
  announcer.flush();
  assert.equal(out.length, 3);
  clock += 60_000;
  assert.equal(announcer.announce(['x']), true);
});

// From the 0.1.0 suite, rewritten for per-origin locks: the lock grows with each lock of an origin.
// Each round starts an hour later, past the hourly limit, so only the doubling is under test.
function lockRounds(state, gate, rounds) {
  for (let round = 0; round < rounds; round += 1) {
    const { code } = gate.codeFor('p1', { origin: A, name: 'One' });
    for (let i = 0; i < 5; i += 1) gate.verify('p1', A, wrong(code));
    state.clock += HOUR + 1;
  }
}

test('an origin\'s lock doubles with each lock, and a pairing resets the growth', () => {
  const { state, gate } = setup();
  lockRounds(state, gate, 2);
  assert.deepEqual(state.locks.map(([, ms]) => ms), [LOCK_BASE_MS, 2 * LOCK_BASE_MS]);
  const { code } = gate.codeFor('p1', { origin: A, name: 'One' });
  assert.equal(gate.verify('p1', A, code).ok, true);
  lockRounds(state, gate, 1);
  assert.equal(state.locks.at(-1)[1], LOCK_BASE_MS);
});

test('an origin\'s lock stops growing at its maximum', () => {
  const { state, gate } = setup();
  lockRounds(state, gate, 10);
  assert.ok(state.locks.every(([, ms]) => ms <= LOCK_MAX_MS));
  assert.equal(state.locks.at(-1)[1], LOCK_MAX_MS);
});

test('wrong tries count across a code expiring and a new code', () => {
  const { state, gate } = setup();
  const first = gate.codeFor('p1', { origin: A, name: 'One' }).code;
  for (let i = 0; i < 4; i += 1) gate.verify('p1', A, wrong(first));
  state.clock += CODE_TTL_MS;
  const second = gate.codeFor('p1', { origin: A, name: 'One' }).code;
  const last = gate.verify('p1', A, wrong(second));
  assert.equal(last.retryInMs, LOCK_BASE_MS);
});
