import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PairingCodes, CODE_TTL_MS, MAX_WRONG_ATTEMPTS, LOCK_BASE_MS, LOCK_MAX_MS } from '../src/pairing.js';

function clock(start = 1_000) {
  let t = start;
  const now = () => t;
  now.advance = (ms) => { t += ms; };
  return now;
}

test('code is 6 digits', () => {
  const codes = new PairingCodes();
  assert.match(codes.current().code, /^\d{6}$/);
});

test('verify consumes code and rotates', () => {
  const rotations = [];
  const codes = new PairingCodes({ onRotate: (c) => rotations.push(c) });
  const { code } = codes.current();
  assert.equal(codes.verify(code), true);
  assert.equal(rotations.length, 2);
});

test('reused code fails', () => {
  const codes = new PairingCodes();
  const { code } = codes.current();
  assert.equal(codes.verify(code), true);
  if (codes.current().code !== code) assert.equal(codes.verify(code), false);
});

test('expired code fails and rotates', () => {
  const now = clock();
  const rotations = [];
  const codes = new PairingCodes({ now, onRotate: (c) => rotations.push(c) });
  const { code } = codes.current();
  now.advance(CODE_TTL_MS);
  assert.equal(codes.verify(code), false);
  assert.equal(rotations.length, 2);
});

test('current() rotates an expired code', () => {
  const now = clock();
  const codes = new PairingCodes({ now });
  const first = codes.current();
  now.advance(CODE_TTL_MS);
  assert.ok(codes.current().expiresAt > first.expiresAt);
});

test('five wrong tries rotate the code and lock pairing, even for the right code, for a growing time', () => {
  const now = clock();
  const rotations = [];
  const locks = [];
  const codes = new PairingCodes({ now, onRotate: (c) => rotations.push(c), onLock: (ms) => locks.push(ms) });
  const wrongFor = () => (codes.current().code === '000000' ? '000001' : '000000');
  const fail5 = () => { for (let i = 0; i < MAX_WRONG_ATTEMPTS; i++) assert.equal(codes.verify(wrongFor()), false); };

  fail5();
  assert.equal(rotations.length, 2);
  assert.equal(codes.lockedFor(), LOCK_BASE_MS);
  assert.equal(codes.verify(codes.current().code), false);
  assert.equal(rotations.length, 2); // a try while locked neither counts nor rotates

  now.advance(LOCK_BASE_MS);
  assert.equal(codes.lockedFor(), 0);
  fail5();
  assert.equal(codes.lockedFor(), 2 * LOCK_BASE_MS);
  assert.deepEqual(locks, [LOCK_BASE_MS, 2 * LOCK_BASE_MS]);

  now.advance(2 * LOCK_BASE_MS);
  assert.equal(codes.verify(codes.current().code), true);
  fail5();
  assert.equal(codes.lockedFor(), LOCK_BASE_MS); // a successful pairing resets the growth
});

test('the lockout stops growing at its maximum', () => {
  const now = clock();
  const codes = new PairingCodes({ now });
  for (let round = 0; round < 20; round++) {
    for (let i = 0; i < MAX_WRONG_ATTEMPTS; i++) codes.verify(codes.current().code === '000000' ? '000001' : '000000');
    assert.ok(codes.lockedFor() <= LOCK_MAX_MS);
    now.advance(codes.lockedFor());
  }
  for (let i = 0; i < MAX_WRONG_ATTEMPTS; i++) codes.verify(codes.current().code === '000000' ? '000001' : '000000');
  assert.equal(codes.lockedFor(), LOCK_MAX_MS);
});

test('wrong tries count across code expiry', () => {
  const now = clock();
  const codes = new PairingCodes({ now });
  for (let i = 0; i < MAX_WRONG_ATTEMPTS - 1; i++) codes.verify(codes.current().code === '000000' ? '000001' : '000000');
  now.advance(CODE_TTL_MS);
  codes.verify(codes.current().code === '000000' ? '000001' : '000000');
  assert.equal(codes.lockedFor(), LOCK_BASE_MS);
});

test('non-digit or non-string input is refused', () => {
  const codes = new PairingCodes();
  assert.equal(codes.verify('abc'), false);
  assert.equal(codes.verify(123456), false);
  assert.equal(codes.verify(undefined), false);
});
