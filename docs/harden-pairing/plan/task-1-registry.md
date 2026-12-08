# Task 1: Registry and test setup

**Delivers:**
- 18: a pairing with no turn started for longer than the expiry is refused.
- 19: a pairing with a turn started within the expiry stays valid.
- 20: the registry gives `tuin list` when each pairing was last used.
- 21: a pairing made before this release counts from the first start of this release, and is listed as not used since the upgrade.
- 22: an expired pairing is refused and removed from the registry.
- 23: a page's own valid token can end its pairing.
- 24: a token for another app, or no token, removes nothing.
- Edge case: `tuin unpair` while Tuin records a use leaves the pairing removed.
- The repo gets a test runner, an `npm test` script and a `CLAUDE.md`.

**Owns:** `package.json`, `CLAUDE.md`, `src/registry.js`, `test/registry.test.js`
**Consumes:** none
**Produces:** in `src/registry.js`, for tasks 4 and 5:
```js
export const PAIRING_TTL_MS;      // 30 * 24 * 60 * 60 * 1000
export const TOUCH_INTERVAL_MS;   // 60 * 60 * 1000
export function projectIdFor(origin, name);  // unchanged
export class Registry {
  constructor(file, { now = Date.now } = {});
  check(projectId, token);        // 'ok' | 'missing' | 'mismatch' | 'expired'
  verifyToken(projectId, token);  // boolean: check(...) === 'ok'
  issueToken(projectId, { name, origin }); // returns the token
  touch(projectId);               // records a turn start
  endPairing(projectId, token);   // boolean: removed
  remove(projectId);              // boolean: removed (unchanged contract)
  prepare();                      // { migrated, expired }: numbers of records
  list();                         // [{ id, name, origin, pairedAt, activeSince, lastUsedAt, expired }]
}
```
**Kind:** judgement

## The record
`projects.json` stays one JSON object keyed by project id. Each record:

| Field | Type | Set by |
| --- | --- | --- |
| `name`, `origin`, `tokenHash`, `pairedAt` | as today (`src/registry.js:40-45`) | `issueToken` |
| `activeSince` | ISO string | `issueToken` (= now), or `prepare` for a 0.1.x record (= now) |
| `lastUsedAt` | ISO string or `null` | `null` at `issueToken`; `touch` sets it |

**Expiry rule:** a record is expired when `now - max(lastUsedAt ?? 0, activeSince) > PAIRING_TTL_MS`. A record with no `activeSince` (a 0.1.x record that `prepare` has not seen yet) is never expired: `tuin list` can run before the first `tuin start` of this release and must not report a legacy pairing as expired.

## Behaviour
- `check(projectId, token)`:
  - `'missing'` when `token` is not a non-empty string, or no record exists.
  - `'mismatch'` when a record exists and the token's hash differs. Compare as `verifyToken` does today, with `timingSafeEqual` on equal-length buffers (`src/registry.js:50-57`).
  - `'expired'` when the hash matches but the record is expired. The record is removed under the lock first, and only if it is still the same record (same `tokenHash`) and still expired when re-read.
  - `'ok'` otherwise.
  - Reads without the lock. Only the expiry removal takes it.
- `touch(projectId)`: does nothing if the record's `lastUsedAt` is less than `TOUCH_INTERVAL_MS` old. Otherwise, under the lock: re-read the file; if the record no longer exists, write nothing; else set `lastUsedAt` to now and write. This is what makes `tuin unpair` stick (open question 9).
- `endPairing(projectId, token)`: under the lock, re-read the file. Remove the record only if `check` would say `'ok'` or `'expired'` for this token, and return whether it removed it. A `'missing'` or `'mismatch'` token removes nothing and returns `false`.
- `issueToken`, `remove`, `prepare`: every write happens under the lock, reading the file inside it.
- `prepare()`: under the lock, set `activeSince = now` and `lastUsedAt = null` on every record that has no `activeSince`, then remove every expired record. Write once, only if something changed. Return the counts.
- `list()`: no lock. Each entry carries `activeSince` and `lastUsedAt` (`undefined` and `null` for an unprepared 0.1.x record) and `expired` (boolean, by the expiry rule).

## The lock
- The lock is the file `${file}.lock`, created with `fs.openSync(lockPath, 'wx', 0o600)`. `'wx'` fails with `EEXIST` when the file exists (Node `fs` flags; this is how the repo's Node 20 behaves).
- On `EEXIST`, retry every 10 ms for up to 2 s. A lock file whose `mtimeMs` is more than 10 s old is stale: unlink it and retry.
- To pause between retries without making the API async, use `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10)`. Verified on this repo's Node 20.19.0: it blocks the main thread for the given milliseconds.
- After 2 s, throw `new Error('The Tuin registry is locked by another process: ' + lockPath)`.
- Close the descriptor and unlink the lock in a `finally`.
- The existing temp-file-then-rename write (`src/registry.js:29-35`) stays, inside the lock.

## Test setup
- `package.json`: add `"scripts": { "start": …unchanged…, "test": "node --test test/*.test.js" }`. The shell expands the glob. Verified on Node 20: `node --test test/*.test.js` runs `node:test` files. Do not add any dependency.
- `CLAUDE.md` (new):
  ```markdown
  # Tuin

  - Install: `npm ci`. Test: `npm test` (Node's built-in runner, files in `test/*.test.js`).
  - ESM only, Node 18 or newer, no build step, no runtime dependency beyond `ws`.
  - `client/` has no Node imports: apps copy it and browsers load it unchanged.
  - Never remove or rename anything in `client/protocol.js`; apps run frozen copies of the client.
  - Tests start the bridge on port 0 with a temp home; never use `~/.tuin`.
  ```

## Steps
- [ ] Step 1: write the failing tests in `test/registry.test.js`. Use `node:test` and `node:assert/strict`. Each test makes a temp folder with `fs.mkdtempSync(path.join(os.tmpdir(), 'tuin-reg-'))` and a `Registry(path.join(dir, 'projects.json'), { now: () => clock })` with a `let clock` the test moves. Assertions:
  - "issueToken then check is ok": `check(id, token) === 'ok'`; `check(id, 'other') === 'mismatch'`; `check('nope', token) === 'missing'`; `check(id, '') === 'missing'`.
  - "check returns expired after the TTL and removes it": issue at t0, move the clock to `t0 + PAIRING_TTL_MS + 1`, `check === 'expired'`, then `list()` has no entry for the id and `check === 'missing'`.
  - "touch keeps a pairing alive": issue at t0, touch at `t0 + PAIRING_TTL_MS - 1000`, move to `t0 + PAIRING_TTL_MS + 1000`, `check === 'ok'`.
  - "touch writes at most once per interval": touch at t0+1, read `projects.json` with `fs.readFileSync` and record `lastUsedAt`; touch again at `t0 + 2`: `lastUsedAt` unchanged on disk; touch at `t0 + TOUCH_INTERVAL_MS + 2`: changed.
  - "touch after remove does not bring a record back": issue, `remove(id)`, move the clock past the touch interval, `touch(id)`, then the raw file has no key `id`.
  - "endPairing removes a matching token": returns `true`; then `check === 'missing'`.
  - "endPairing with another token removes nothing": `endPairing(id, 'wrong') === false`, `endPairing(otherId, token) === false`, and `check(id, token) === 'ok'`.
  - "prepare dates 0.1.x records from now": write a 0.1.x file by hand (`{ [id]: { name, origin, tokenHash, pairedAt: '2026-01-01T00:00:00.000Z' } }`, with `tokenHash` = sha256 hex of a known token); `prepare()` returns `{ migrated: 1, expired: 0 }`; `list()[0].activeSince` equals `new Date(clock).toISOString()` and `lastUsedAt === null`; `check(id, knownToken) === 'ok'`.
  - "an unprepared 0.1.x record is not expired": same hand-written file, no `prepare`: `list()[0].expired === false`.
  - "prepare removes expired records": issue at t0, move past the TTL, `prepare()` returns `{ migrated: 0, expired: 1 }`.
  - "list returns lastUsedAt and activeSince": after issue and a touch, the entry has both as ISO strings and `expired === false`.
  - "a held lock makes a write wait": create `projects.json.lock` by hand; `issueToken` throws an error whose message names the lock path, after about 2 s. Then create the lock again with `fs.utimesSync` setting its times 60 s in the past; `issueToken` succeeds (the stale lock is removed).
  - "files stay owner-only": after `issueToken`, `fs.statSync(file).mode & 0o777 === 0o600`, and no `.lock` file remains.
- [ ] Step 2: run it: `node --test test/registry.test.js`. Expected: FAIL, because `check`, `touch`, `endPairing`, `prepare`, `PAIRING_TTL_MS` do not exist.
- [ ] Step 3: implement `src/registry.js` to the interface and behaviour above. Keep `projectIdFor`, `hashToken`, `read` and the mode-0600 write as they are. Add the `test` script and `CLAUDE.md`.
- [ ] Step 4: run `node --test test/registry.test.js`. Expected: PASS. Then run `npm run test -- --test-name-pattern=TTL`. Expected: the script starts the runner; failures in other tasks' files are theirs, written in parallel in this wave.
- [ ] Commit message: `feat: pairing expiry, last use and a lock on the registry`
