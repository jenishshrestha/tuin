# feat/update-check — Code Review

**Request changes.** 0 CRITICAL · 2 HIGH · 1 MEDIUM · 2 LOW

| | |
| --- | --- |
| Blocking | HIGH · `src/update-check.js:33` · the npm response has no size cap and no total deadline |
| Blocking | HIGH · `src/update-check.js:25` · `fetchLatest` is never run by a test, so criterion 3 is only half covered |
| Branch | `feat/update-check` at `4a75b40` over `origin/main` (`c29d0bd`) · 5 files, +183 −5 · 2026-12-08 |
| Reviewed against | security · performance · CLAUDE.md |
| Scans | secrets clean · dependencies clean (0 new, 0 pre-existing) · code clean (semgrep p/owasp-top-ten) |
| Not applicable | `security-web.md` (no browser code) · `security-llm.md` (no model code) · project skills (none exist) |
| Failed to load | none |
| Read outside the diff | 6, plus one local probe, listed below |

## By area
| Area | Level | Worst finding | What lifts it to A |
| --- | --- | --- | --- |
| Security (`security.md`) | C | HIGH · `src/update-check.js:33` · unbounded response | Cap body, add hard deadline |
| Performance | C | HIGH · `src/update-check.js:33` · unbounded response | Same fix |
| CLAUDE.md | A | — | — |
| Quality | B | MEDIUM · `test/update-check.test.js:45` · repeated assertion | Delete the test |
| Criteria | C | HIGH · `src/update-check.js:25` · real lookup untested | Test `fetchLatest` against a local server |

## Acceptance criteria
| # | Criterion | Covered by | Status |
| --- | --- | --- | --- |
| 1 | Prints `Tuin <latest> is available (you have <current>): …` | `test/cli.test.js:155` | covered |
| 2 | npm asked at most once a day, cached in TUIN_HOME | `test/update-check.test.js:50`, `test/cli.test.js:155` | covered |
| 3 | Offline or failure: silent, not delayed, no crash | `test/update-check.test.js:77` (fake lookup only) | partial |
| 4 | `TUIN_NO_UPDATE_CHECK=1` turns it off | `test/update-check.test.js:69` | covered |
| 5 | No new dependency; Node 18, no fetch warning | inspection | covered |
| 6 | README says what is requested and how to turn it off | `README.md:84`, `README.md:174` | covered |
| 7 | No test or CI run reaches npm | `test/cli.test.js:74`, `:178` | covered |

Criterion 3: only the injected fake fails in tests; the real `fetchLatest` (timeout, non-200, bad JSON, socket error) never runs, and "not delayed" holds by inspection (`bin/tuin.js:66` is not awaited) with no test. Criterion 5: `package.json` is not in the diff and the lookup uses `node:https`, not `fetch`. Criterion 7: every spawn of `tuin start` sets the opt-out, or (`cli.test.js:155`) seeds a fresh cache so no lookup is made.

## Read outside the diff
- `bin/tuin.js:86-89` — SIGINT ends with `process.exit(0)`, so a pending lookup cannot keep the process alive on exit.
- `bin/tuin.js:36-37` — `ensureHome(home)` runs before the check, so the cache write has its 0700 folder.
- `test/*.js` (grep for `binPath`) — only `cli.test.js` spawns the CLI; `e2e.test.js` does not, so no other test reaches npm.
- `.github/workflows/test.yml:18,26` — CI runs `npm test` on Node 18, 22, 24, 26 with no extra env; given the above, nothing reaches npm.
- `README.md:11` — the "Nothing passes through a server of ours" claim; still true, as npm is not Tuin's server, and the new bullet discloses the request.
- `package.json:52-54` — dependencies unchanged (`ws` only).
- A local probe of the same request shape against a local HTTP server (scratchpad, not the repo): a server that stalls before headers is cut at the timeout; one that stalls mid-body leaves the promise pending forever (no crash, socket destroyed); one that drips a byte below the idle interval runs past the timeout for as long as it likes.

## Findings, by file

### `src/update-check.js`

**HIGH · line 33 · unbounded outbound response**
- What: `body += chunk` has no size cap, and `timeout: TIMEOUT_MS` is the socket idle timeout, so a response that keeps dripping bytes is never cut off and can grow without limit in the long-running bridge.
- Why: this is the bridge's first outbound call; a hostile or broken registry (or an intercepting proxy) could hold a socket open indefinitely and push memory up until the bridge crashes, which breaks criterion 3's "no crash".
- Rule: `security.md` §8 (timeouts and size limits on every outbound call), `performance.md` §3; the cost grows with the response size and duration · a test would have caught it: yes, a local server that drips or sends a large body.
- Fix: destroy the request and resolve `null` once `body.length` passes a small cap (the real answer is about 2 KB; 64 KB is ample), and add a `setTimeout(…, TIMEOUT_MS)` overall deadline, cleared on settle and `unref()`ed, that destroys the request and resolves `null`.

**HIGH · line 25 · real lookup untested**
- What: `fetchLatest` has a hard-coded URL and `https.get`, so no test runs it; its timeout, non-200, malformed-JSON and error paths are unverified, and the probe shows a mid-body stall leaves its promise unsettled (the `'end'` and `'error'` handlers never fire).
- Why: criterion 3 is about exactly these failures, and the only failure tests use an injected fake that throws or returns `null`.
- Rule: severity table, uncovered acceptance criterion · a test would have caught it: yes, the stalled-body case.
- Fix: take `{ url = LATEST_URL, get = https.get }` as parameters and test against a local `http` server on port 0: a 404, `{not json`, `{"version":5}`, a stall before headers, a stall mid-body, a drip and an oversized body each give `null` within the deadline.

**LOW · line 58 · a future `checkedAt` freezes the cache**
- What: `now() - saved.checkedAt < CHECK_INTERVAL_MS` is also true when `checkedAt` is in the future, so a clock that was once set forward and then corrected suppresses lookups until the clock catches up.
- Why: the user stops hearing about releases, silently; nothing worse.
- Rule: `security.md` §6 (validate what crossed a boundary on arrival) · a test would have caught it: yes, a cache with `checkedAt: now + 1e10`.
- Fix: treat the cache as fresh only when `0 <= now() - saved.checkedAt < CHECK_INTERVAL_MS`.

### `README.md`

**LOW · line 174 · "sends nothing about you"**
- What: the request carries no data, but npm still sees the computer's IP address and the time of each daily check.
- Why: for a product whose pitch is local-first, the privacy line should be exact.
- Rule: `security.md` §4 · a test would have caught it: no, documentation.
- Fix: say "It sends no data about you, your pages or your pairings; like any request, npm sees your IP address."

### `test/update-check.test.js`

**MEDIUM · line 45 · repeated assertion**
- What: "the same or an older version reports nothing" asserts only the same-version case, which the `isNewer` test (line 25) and the caught-up test (line 63) already cover; no older version is tried.
- Why: test bloat, and its name claims a case it does not test.
- Rule: Quality pass, test bloat · a test would have caught it: n/a.
- Fix: delete it.

## Top 3 priority fixes
1. `src/update-check.js:33` — cap the body and add an overall, unref'd deadline that resolves `null`.
2. `src/update-check.js:25` — make the URL and `get` injectable and test the failure paths against a local server.
3. `test/update-check.test.js:45` — delete the repeated test.

## Done well
- Nothing from the network or the cache reaches the terminal unless it matches `^\d+\.\d+\.\d+$` (`isNewer`), so a hostile version string or a damaged cache cannot inject escape sequences; a non-object or damaged cache falls back to a lookup.
- The check is fire-and-forget after the bridge is serving, every failure resolves to `null`, and the cache is written 0600 inside the 0700 home, with the mode asserted in a test.
- The CLI tests default to the opt-out, and the one end-to-end test of the message seeds a fresh cache instead of reaching npm.

## Built but not asked for
- Nothing. Ignoring pre-releases in `isNewer` and the 0600 cache mode are reasonable parts of criteria 1 and 2.

## Blind spots
- The real registry answer (`/tuin-cli/latest` returns `{ version }`) is assumed; only a manual `tuin start` with an expired cache confirms it end to end.
- "Not delayed" holds by reading `bin/tuin.js:66`; a CLI test with a lookup that never settles would pin it, once the lookup is injectable.
- TLS trust is Node's default CA store; nothing here weakens it, and nothing tests it.

---
Stack: Node.js (>= 18) ES modules, `node:https`, `node:test`; Markdown README. Passes applied shallowly: none.

## Fixes · 2026-12-08
The developer asked for every valid finding to be fixed. All five were valid.

| Finding | Status |
| --- | --- |
| HIGH · `src/update-check.js:33` · unbounded response | Fixed: one 2 s deadline over the whole lookup, `unref()`ed, and the body is capped at 64 KB |
| HIGH · `src/update-check.js:25` · real lookup untested | Fixed: `fetchLatest({ url, timeoutMs })` is tested against a local server: a normal answer, 404, broken JSON, a non-string version, nothing listening, a stall before headers, a stall mid-body, a drip, an oversized body |
| MEDIUM · `test/update-check.test.js:45` · repeated assertion | Fixed: deleted |
| LOW · `src/update-check.js:58` · future `checkedAt` | Fixed: a cache is fresh only when its age is between 0 and a day |
| LOW · `README.md:174` · privacy line | Fixed: says npm sees the IP address and when the check ran |
