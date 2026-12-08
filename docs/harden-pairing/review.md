# Harden pairing — Code Review

**Approve with changes.** 0 CRITICAL · 0 HIGH · 3 MEDIUM · 6 LOW

| | |
| --- | --- |
| Blocking | nothing |
| Branch | `feat/harden-pairing` at `52d2b76` over `main` (`a953c96`) · 29 files, +3906 −147 (package-lock.json left out) · 2026-12-08 |
| Reviewed against | security · security-web · performance · CLAUDE.md |
| Scans | secrets clean · dependencies clean (nothing added or bumped) · code clean |
| Not applicable | `security-llm.md` (prompt and agent call unchanged) · project skills (none in repo) |
| Failed to load | none |
| Read outside the diff | 5, listed below |

## By area
| Area | Level | Worst finding | What lifts it to A |
| --- | --- | --- | --- |
| Security (`security.md`, `security-web.md`) | A | LOW · `src/server.js:333` · end hello resets session | optional |
| Performance | A | LOW · `src/server.js:453` · two reads per turn | optional |
| CLAUDE.md | A | — | — |
| Quality | B | MEDIUM · `src/server.js:432` · turn never settles | answer every chat with `done` |
| Criteria | B | MEDIUM · `bin/tuin.js:76` · codes hidden past 20 | list every pending code |

## Acceptance criteria
| # | Criterion | Covered by | Status |
| --- | --- | --- | --- |
| 1 | B pairs while A is locked | `test/server.test.js:68` | covered |
| 2 | Locked A refused, told when | `test/server.test.js:75` | covered |
| 3 | Paired page ready while A locked | `test/server.test.js:87` | covered |
| 4 | Machine-wide cap, pause, ends | `test/server.test.js:96`, `test/pairing.test.js:146,161` | covered |
| 5 | B's code unchanged | `test/pairing.test.js:112` | covered (unit) |
| 6 | Per-origin unpaired limit | `test/server.test.js:114` | covered |
| 7 | Paired turns run at the limit | `test/server.test.js:136` | covered |
| 8 | Valid token ready at the limit | `test/server.test.js:127` | covered |
| 9 | No hello, closed | `test/server.test.js:145` | covered |
| 10 | One line per code | `test/server.test.js:152` | covered |
| 11 | Requests per minute, held count | `test/pairing.test.js:217` | covered (unit) |
| 12 | 0.1.0 not told not-running | `test/server.test.js:168` | covered |
| 13 | Turn within 2 s under flood | `test/server.test.js:179` | covered |
| 14 | Own code, name, origin | `test/server.test.js:214` | covered |
| 15 | Code bound to origin and name | `test/server.test.js:231` | covered |
| 16 | Single use, expires | `test/pairing.test.js:65,72` | covered (unit) |
| 17 | Code without reload | `test/server.test.js:249`, `test/cli.test.js:110` | covered, see note |
| 18 | Lapsed: refused, re-pair, code | `test/server.test.js:262,274` | covered |
| 19 | Used pairing ready | `test/server.test.js:284` | covered |
| 20 | `tuin list` last used | `test/cli.test.js:33` | covered |
| 21 | 0.1.x counts from upgrade | `test/registry.test.js:109`, `test/cli.test.js:33,48` | covered, see note |
| 22 | Expired removed | `test/server.test.js:262`, `test/registry.test.js:51` | covered |
| 23 | Ended token refused | `test/server.test.js:296,334` | covered |
| 24 | Wrong token removes nothing | `test/server.test.js:308`, `test/registry.test.js:100` | covered |
| 25 | One call, forgets token | `test/client.test.js:65` + README | covered |
| 26 | Unreachable keeps token | `test/client.test.js:109,120,132` | covered |
| 27 | No re-pair after ending | `test/client.test.js:183`, `test/server.test.js:321` | covered |
| 28 | README | manual | not automatable |

17: holds in normal use; with more than 20 codes pending the page's code can be hidden (`bin/tuin.js:76`). 21: the migration is unit-tested; `startBridge`'s call to `registry.prepare()` has no test. 28: read against the README, all seven items are there.

## Read outside the diff
- `src/server.js:476-512` — `onFrame` gates chat on `tab.ready`, so the budget reset in `onChat` cannot be replayed; also exposed the mismatch hang.
- `src/server.js:213-217`, `:266-270` — a cancelled turn sends no second `done` after the end's `not-paired`.
- `src/server.js:120-123` — what `resetSession` drops on an end hello that removed nothing.
- `src/registry.js:40-56` — a corrupt file throws rather than being overwritten with `{}`; every `write` sits inside `withLock`.
- `client/index.js:229-236` — an `error` frame outside pairing never settles a turn, in both clients.

## Findings, by file

### `src/server.js`

**MEDIUM · line 432 · a tab with a replaced token hangs on its next turn**
- What: On `mismatch`, `onChat` sets `tab.ready = false` and sends no `unpaired`, so the client (0.1.0 and new) stays `ready`. Its next `send()` hits the `!tab.ready` gate at line 501, which answers with an `error` frame that carries no turn id. Both clients ignore that frame, so the turn never settles.
- Why: This is the normal path after expiry when several tabs are open (open question 8). A user who retries instead of reloading gets a turn that does not end until the socket is dropped after 8 frames.
- Rule: intent Constraints (0.1.0 calls keep working) · errors surfaced · a test would have caught it: yes, a second `chat` in `test/server.test.js:363`
- Fix: Keep `tab.ready` true on `mismatch` so every turn gets the same `done` `not-paired`, or have the gate at line 501 answer a `chat` with a `done` carrying its id.

**MEDIUM · line 364 · the terminal says nothing when pages are refused at a limit**
- What: A page refused at the unpaired limit (line 364) or the pre-hello limit (line 539) gets `busy`, and nothing is logged. Four origins with 32 waiting tabs each fill `UNPAIRED_TOTAL` with only four announcements and no held-back summary.
- Why: Open question 17 accepts that a page using many origins can hold up pairing only "provided the terminal says that pairing is held up". Here the user's page shows "Connecting…" and the terminal stays quiet.
- Rule: intent Open question 17 · a test would have caught it: yes, assert a log line in `test/server.test.js:114`
- Fix: Log a rate-limited line (at most one a minute) with the number of pages refused, saying that pairing is held up and to close unknown pages.

**LOW · line 333 · an end hello with no valid token still resets the app's conversation**
- What: `endPairing` calls `resetSession(state)` whether or not `registry.endPairing` removed anything. A hello with `end: true` and a missing or wrong token therefore drops that project's conversation.
- Why: Criterion 24 says such a request changes nothing. Only the same origin can do this, and it already shares the app's storage, so the impact is small.
- Rule: `security.md` §3 (identifiers are claims) · a test would have caught it: yes, a resume check after `test/server.test.js:308`
- Fix: Call `resetSession` only when `removed` is true.

**LOW · line 453 · the registry is read twice per turn**
- What: `onChat` reads and parses `projects.json` in `registry.check` (line 428), then reads it again in `registry.touch`.
- Why: The cost per turn grows with the number of paired projects. It is small today.
- Rule: `performance.md` §2 · a test would have caught it: no
- Fix: Optional: let `check` return the record and pass it to `touch` for the interval test.

### `bin/tuin.js`

**MEDIUM · line 76 · Enter lists only the 20 oldest codes**
- What: Enter prints `pending.slice(0, 20)` in creation order, so with more than 20 codes pending the newest ones are hidden behind "…and N more". The newest is usually the user's own page.
- Why: Open question 10 and criterion 17 say the user can get their page's code even while requests are held back. The README and the held-back line both say Enter lists "every" pending code.
- Rule: intent Open question 10, criterion 17 · a test would have caught it: yes, 21 origins asking before the page in `test/cli.test.js:110`
- Fix: Print every pending code, newest first. The list is bounded at one per origin by the limits. Alternatively, list pages that are still waiting before closed ones.

### `src/pairing.js`

**LOW · line 55 · a second app on an origin is not offered a code when the first app's code expires**
- What: Since the late change, the timer only drops expired codes. When one app's code lapses unused, another waiting app on the same origin gets no code, and `renewCodes` (`src/server.js:306`) gives the slot back to the older tab first.
- Why: Open question 7 says the other app is shown "once that code is used or expires". It is shown only once the code is used, or after the first tab closes.
- Rule: intent Open question 7 · a test would have caught it: yes, two names on one origin, then `clock += CODE_TTL_MS` and `renewCodes()`
- Fix: When a slot frees up on expiry, give it to the waiting app that has not held it yet, or rotate it between waiting apps.

### `src/registry.js`

**LOW · line 71 · taking over a stale lock can let two processes hold it**
- What: Two waiters that both see a stale lock can interleave `stat`, `unlink` and `open`, so the second unlinks the lock the first has just created and both go ahead.
- Why: This needs a crashed holder and two writers in the same few milliseconds. The cost is one lost write to `projects.json`.
- Rule: `security.md` §6 · a test would have caught it: no, it is a race
- Fix: Take over a stale lock by renaming it to a unique name first and continue only if the rename succeeded, or compare the inode before unlinking.

### `client/index.js`

**LOW · line 190 · a token issued on this connection is not recorded as its token**
- What: `PAIRED` stores the new token but leaves `connToken` null. A later `unpaired` on that connection then keeps the dead token in storage.
- Why: It grants no access, since the token is refused. But the next hello and `endPairing()` send a dead token.
- Rule: errors surfaced · a test would have caught it: yes, pair then `unpaired` in `test/client.test.js`
- Fix: Set `connToken = frame.token` when storing it.

### `test/registry.test.js`

**LOW · line 12 · temp folders are never removed**
- What: Each `setup()` creates a `tuin-reg-` folder in the OS temp directory and never deletes it.
- Why: Every run leaves files behind, while the other test files clean up after themselves.
- Rule: Quality · a test would have caught it: no
- Fix: Pass `t` in and add `t.after(() => fs.rmSync(dir, { recursive: true, force: true }))`.

## Top 3 priority fixes
1. `src/server.js:432`: answer every chat on a tab with a replaced token with a `done` that carries its id.
2. `bin/tuin.js:76`: list every pending code, newest first.
3. `src/server.js:364`: log when pages are refused at a limit.

## Done well
- Every registry write takes the lock and re-reads the file inside it, and `touch` never recreates a removed record, so `tuin unpair` sticks against the running server.
- One flag-guarded helper (`setCounted`) maintains the pre-hello and unpaired counts. `closeTab` and `onTabClosed` both use it, so the counts cannot double-decrement, go negative or leak, whatever order sockets close in.
- The 0.1.0 fixture is byte-identical to `main` (same blob hashes) and runs against the new server for criterion 12 and edge case 3. `client/protocol.js` only gains things.

## Built but not asked for
- `tuin` reads its version from `package.json` (`851f048`), with a test.
- A 100-frames-a-second budget for paired connections. It supports criterion 13 but no criterion asks for it.

## Blind spots
- The flood test sends tiny frames. Max-size (1 MiB) frames from many sockets that keep reconnecting are untested; a load test with frames of that size would cover it.
- No test covers the pre-hello limits (32 per origin, 512 in all), and nothing checks that the counts return to zero (fill, close all, fill again).
- No test runs two processes against the lock. A child process running `tuin unpair` while the server calls `touch` would pin that edge case.
- `tuin start` now reads stdin through `readline`. Check by hand that `tuin start &` is not stopped by SIGTTIN.
- No test starts the server on a 0.1.x `projects.json` to check that `startBridge` migrates it.

---
Stack: JavaScript, ESM on Node 18+: a `ws` WebSocket server, `node:fs` and `node:crypto`, `node:test`; plus a browser client in plain JS using WebSocket and localStorage. Passes applied shallowly: none, though how many sockets a browser page can open, which bounds the flood cases, was not checked.

## Fixes · 2026-12-08
The developer asked for every valid finding to be fixed. All nine were valid; none was outside the code's reach, deliberate or moot.

| Finding | Status |
| --- | --- |
| MEDIUM · `src/server.js:432` · replaced-token tab hangs | Fixed in `9d5a56d`: every chat on such a tab gets `done` `not-paired` with its id, 0.1.0 client included |
| MEDIUM · `src/server.js:364` · refusals not logged | Fixed: one line a minute counting refusals at both limits |
| LOW · `src/server.js:333` · end hello resets the session | Fixed: the session resets only when the pairing was removed |
| LOW · `src/server.js:453` · two reads per turn | Fixed: `registry.inspect` returns the record, `touch` takes it |
| MEDIUM · `bin/tuin.js:76` · Enter lists 20 oldest | Fixed: every code, newest first |
| LOW · `src/pairing.js:55` · freed slot not offered | Fixed: a freed slot goes first to the waiting app on that origin that has not held it |
| LOW · `src/registry.js:71` · stale-lock race | Fixed: takeover renames the stale lock first; a narrow window between stat and rename remains |
| LOW · `client/index.js:190` · `connToken` on `paired` | Fixed |
| LOW · `test/registry.test.js:12` · temp folders | Fixed |

Suite after the fixes: 89 tests, 89 pass.
