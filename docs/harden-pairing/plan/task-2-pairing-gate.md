# Task 2: Pairing gate and announcer

**Delivers:**
- 1: origin A locked, origin B's correct code pairs B.
- 2: origin A locked, A's correct code is refused, with the time until it may try again.
- 4: wrong codes from any number of origins are checked no more than 20 an hour in all; when wrong codes come from many origins and that cap is reached, pairing pauses for every origin and the pause ends on its own. One origin alone never reaches the cap (open question 6).
- 5: A being locked or pairing does not change B's code.
- 10: a request has one code until it is used or expires, so it is shown once per code.
- 11: at most a set number of pairing requests are printed a minute, with a count of those held back.
- 15: a code is valid only for the origin and app name it was issued to.
- 16: a code works once and expires after 5 minutes.
- Open questions 7 and 15: one origin has one live code at a time; a refusal because of the pause is not counted against the origin.
- Edge case: locks live in memory, so a restart clears them.

**Owns:** `src/pairing.js` (rewritten), `test/pairing.test.js`
**Consumes:** none
**Produces:** in `src/pairing.js`, for task 4:
```js
export const CODE_TTL_MS = 5 * 60 * 1000;
export const ORIGIN_MAX_WRONG = 5;
export const LOCK_BASE_MS = 30 * 1000;
export const LOCK_MAX_MS = 15 * 60 * 1000;
export const ORIGIN_WRONG_PER_HOUR = 8;
export const GLOBAL_WRONG_PER_HOUR = 20;
export const ANNOUNCE_PER_MINUTE = 6;

export class PairingGate {
  constructor({ now = Date.now, onLock = (origin, ms) => {}, onPause = (ms) => {} } = {});
  codeFor(projectId, { origin, name });   // { code, expiresAt, fresh } | null
  verify(projectId, origin, candidate);   // { ok: true } | { ok: false, reason, retryInMs }
  release(projectId);                     // void
  expire();                               // string[]: project ids whose codes expired
  pending();                              // [{ projectId, origin, name, code, expiresAt }]
}

export class RequestAnnouncer {
  constructor({ log, now = Date.now, perMinute = ANNOUNCE_PER_MINUTE });
  announce(lines);   // boolean: printed (true) or held back (false)
  flush();           // void
}
```
`PairingCodes` is removed; only `src/server.js` imports it (`src/server.js:11`), and task 4 rewrites that import.
**Kind:** judgement

## `PairingGate`
- **Codes.** A code is six digits from `randomInt(0, 1_000_000)`, zero-padded, as today (`src/pairing.js:24`). Each live code belongs to one project id and one origin, and each origin holds at most one live code (open question 7). A code is live while `now() < expiresAt`, and `expiresAt = now() + CODE_TTL_MS` when issued.
- **`codeFor(projectId, { origin, name })`.**
  - If this project id has a live code, return it with `fresh: false`.
  - Else if `origin` holds another project id's live code, return `null`.
  - Else issue a new code and return it with `fresh: true`.
  - Keep `name` with the code for `pending()`.
- **`verify(projectId, origin, candidate)`.** Check in this order; the first that applies decides.
  1. Paused (`pausedUntil > now`): `{ ok: false, reason: 'paused', retryInMs }`. Not counted.
  2. Origin locked (its `lockedUntil > now`): `{ ok: false, reason: 'locked', retryInMs }`. Not counted.
  3. This project id has no live code, or its code belongs to a different origin: `{ ok: false, reason: 'no-code', retryInMs: 0 }`. Not counted, since no code exists for it to guess.
  4. `candidate` is a string matching `/^\d{6}$/` and equal to the code by `timingSafeEqual` (as `src/pairing.js:42-45`): delete the code, free the origin's slot, reset the origin's wrong-in-a-row count and lock count, and return `{ ok: true }`.
  5. Otherwise the guess is wrong, and counted:
     - The origin's wrong-in-a-row count goes up by 1. Its time is added to the origin's list and to the machine-wide list. Both lists keep only the last hour.
     - When wrong-in-a-row reaches `ORIGIN_MAX_WRONG`, it resets to 0 and the origin locks for `min(LOCK_BASE_MS * 2 ** lockouts, LOCK_MAX_MS)`; `lockouts` goes up by 1. This is today's rule (`src/pairing.js:52-59`), per origin.
     - When the origin's hourly list reaches `ORIGIN_WRONG_PER_HOUR`, the origin locks until its oldest listed time is an hour old, or longer if it is already locked longer.
     - When the machine-wide list reaches `GLOBAL_WRONG_PER_HOUR`, pairing pauses until the oldest listed time is an hour old.
     - Call `onLock(origin, ms)` when an origin's lock starts or grows, and `onPause(ms)` when the pause starts or grows.
     - Return `{ ok: false, reason: 'wrong', retryInMs }`. `retryInMs` is the longer of the origin's lock and the pause still to run, or 0.
- A wrong guess does not change any code, the guessing origin's included. Its code stays valid until used or expired (criterion 5).
- **`release(projectId)`** drops its code and frees its origin's slot.
- **`expire()`** drops every expired code, returns their project ids, and forgets any origin with no lock and an empty hourly list, so memory does not grow with an attacker's origins.
- **`pending()`** lists live codes, oldest first.
- All state is in memory. Nothing is written to disk.

## `RequestAnnouncer`
- `announce(lines)`: if fewer than `perMinute` announcements were printed in the last 60 s, call `log(line)` for each line, record the time, and return `true`. Otherwise add 1 to the held-back count and return `false`.
- `flush()`: if the held-back count is above 0 and no summary was printed in the last 60 s, log exactly ``${n} more pairing request${n === 1 ? ' was' : 's were'} held back. Press Enter in this terminal to list every pending code.``, then reset the count to 0.

## Steps
- [ ] Step 1: write the failing tests in `test/pairing.test.js` with `node:test` and `node:assert/strict`. Use a `let clock = 1_000_000` and `now: () => clock`. A helper gives a wrong code: `const wrong = (c) => (c === '000000' ? '000001' : '000000')`. Assertions:
  - "codeFor is fresh once per code": first call `fresh === true`, second `fresh === false` with the same `code`; after `clock += CODE_TTL_MS`, `fresh === true` with a new `expiresAt`.
  - "one origin has one live code": `codeFor('p1', { origin: 'https://a.test', name: 'One' })` then `codeFor('p2', { origin: 'https://a.test', name: 'Two' })` returns `null`. After `release('p1')`, the second call returns a code.
  - "a code works only for its own app": the code for p1 at origin A, sent as `verify('p2', A, code)`, gives `reason === 'no-code'`; sent as `verify('p1', 'https://b.test', code)`, gives `reason === 'no-code'`; then `verify('p1', A, code).ok === true`.
  - "a code works once": `verify` ok, then the same call gives `reason === 'no-code'`.
  - "a code expires after CODE_TTL_MS": `clock += CODE_TTL_MS`, `verify` gives `reason === 'no-code'`, and `expire()` returns `['p1']` (call `expire` before `verify` in this test).
  - "five wrong codes lock the origin": four wrong give `reason === 'wrong'` and `retryInMs === 0`. The fifth gives `retryInMs === LOCK_BASE_MS` and `onLock` is called with `(A, LOCK_BASE_MS)`. Then the correct code gives `reason === 'locked'` with `retryInMs > 0` (criterion 2).
  - "a locked origin does not stop another origin": lock A as above; B's own code for its own project verifies `ok` (criterion 1).
  - "another origin's lock or pairing does not change a code": take B's code; lock A; pair a third project on origin C; `codeFor` for B returns the same code with `fresh === false` (criterion 5).
  - "the hourly limit locks an origin that keeps guessing": with the first wrong code at `t0`, five wrong codes lock A for 30 s. Move the clock past the lock and send three more wrong codes. The third, the eighth in the hour, calls `onLock` with `(A, t0 + 3_600_000 - clock)`, and A's correct code then gives `reason === 'locked'`.
  - "one origin alone never reaches the pause": from one origin, keep sending wrong codes, moving the clock past each lock, for two simulated hours. `onPause` is never called, and no more than `ORIGIN_WRONG_PER_HOUR` wrong codes are counted in any hour: count the `'wrong'` results in each hour.
  - "wrong codes from three origins pause pairing": eight wrong codes from each of three origins, each with its own project and code. `onPause` is called once the machine-wide list reaches 20. Then a fourth origin's correct code gives `reason === 'paused'`, and its origin is not locked afterwards: move the clock past the pause and it verifies `ok` (open question 15).
  - "a new gate has no locks": lock A on one gate; a new `PairingGate` verifies A's correct code `ok`.
  - "the announcer holds back past the limit and reports the count": with `perMinute: 2` and `log` pushing into an array, three `announce(['x'])` return `true, true, false`. `flush()` logs exactly `1 more pairing request was held back. Press Enter in this terminal to list every pending code.` A second `flush()` logs nothing. After `clock += 60_000`, `announce` returns `true` again.
- [ ] Step 2: run it: `node --test test/pairing.test.js`. Expected: FAIL, because `PairingGate` is not exported.
- [ ] Step 3: rewrite `src/pairing.js` to the interface and behaviour above.
- [ ] Step 4: run it: `node --test test/pairing.test.js`. Expected: PASS.
- [ ] Commit message: `feat: a pairing code per app, locks per origin and a machine-wide cap`
