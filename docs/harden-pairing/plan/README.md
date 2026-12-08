# Harden pairing Implementation Plan

**Intent:** ../intent.md (28 criteria, Decisions 1–5, Open questions 1–18 answered by their "Does not block" defaults; question 4 has no default and is not built)
**Goal:** A page from one origin can affect only its own pairing, pairings lapse after 30 days without a turn or when the app ends them, and Tuin stays responsive whatever pages send.
**Approach:** Replace the single global pairing code with a gate that issues one code per asking app (origin + name), locks per origin, and keeps a machine-wide cap on wrong codes. Give the registry a last-use date, an expiry, a file lock and a token-checked removal. Make the server admit connections by hello rather than at the upgrade, refuse over-limit pages with frames a 0.1.0 client understands, and add one way for a page to end its own pairing. The client gets `endPairing()` and a `disconnected` status. Nothing in the 0.1.0 protocol is removed or renamed.
**Test layers:** Unit and integration, both on Node's built-in runner (`node:test`), run with `npm test`, which runs `node --test test/*.test.js`. Unit tests cover the decisions that live in one module: the pairing gate's codes, locks and caps and the terminal rate limit (`src/pairing.js`), the registry's expiry, migration, lock and token-checked removal against a real temp file (`src/registry.js`), and the client's end-pairing and token handling against a fake socket (`client/index.js`). Integration tests start the real server on port 0 with a temp home and a fake `claude` executable, and connect with `ws` clients that set any `Origin`. They prove the criteria that cross the WebSocket boundary or the registry file: 1–4, 6–10, 12–15, 17–19, 23, 24, 27 and the edge cases. A copy of the 0.1.0 client (taken from `main`) runs against the new server to prove criterion 12, edge case 3 and the "no breaking change" constraint. A CLI test runs `bin/tuin.js` as a child process for criteria 17, 20 and 21. The refusals and abuse cases each have a test: wrong origin or app name (15, 24), locks and the pause (1, 2, 4), connection and frame limits (6, 9, 12, 13). The repo had no test setup; task 1 adds the script and records it in a new `CLAUDE.md`. Run `npm ci` once before any test: the server tests need `ws`.
**Constraints:**
- ESM only (`"type": "module"`), Node 18 or newer, no build step, no new runtime dependency.
- `client/` has no Node imports: it is copied into apps and served to browsers unchanged (`client/index.js:1-2`, `client/protocol.js:1-2`).
- No breaking change for a copy of the 0.1.0 client: its frames, statuses and error codes keep their meaning. The only protocol additions are listed under Protocol below.
- The token stays hashed on disk; `projects.json` and its lock file stay mode 0600 inside a 0700 folder.
- Tuin listens on 127.0.0.1 only.
- Page-supplied text written to the terminal goes through `clean()` (`src/server.js:26`).
- Commit messages follow the repo's style (`feat: …`, `test: …`, `docs: …`) and carry no `Co-Authored-By` trailer.

**Standards:** the plugin's `references/security.md` §2 (untrusted input), §3 (sessions end: expiry, revocation, a logout that cancels work in flight), §6 (registry file) and §8 (rate limits on anything a stranger can call).

## Decided numbers
Constants, exported from the module named, so a later change is one line. They answer open questions 1, 2, 3 and 6.

| Constant | Value | Module | Why |
| --- | --- | --- | --- |
| `PAIRING_TTL_MS` | 30 days | `src/registry.js` | Open question 1 |
| `TOUCH_INTERVAL_MS` | 1 hour | `src/registry.js` | Last use is written at most hourly per pairing |
| `CODE_TTL_MS` | 5 minutes | `src/pairing.js` | As today (criterion 16) |
| `ORIGIN_MAX_WRONG` | 5 | `src/pairing.js` | Wrong codes in a row that lock one origin, as today |
| `LOCK_BASE_MS` / `LOCK_MAX_MS` | 30 s / 15 min | `src/pairing.js` | Today's lock times, doubling per lock, now per origin |
| `ORIGIN_WRONG_PER_HOUR` | 8 | `src/pairing.js` | One origin is held below the machine-wide cap (open question 6) |
| `GLOBAL_WRONG_PER_HOUR` | 20 | `src/pairing.js` | No looser than 0.1.0 (criterion 4); needs three or more origins to reach |
| `ANNOUNCE_PER_MINUTE` | 6 | `src/pairing.js` | Pairing requests printed per minute (criterion 11) |
| `HELLO_TIMEOUT_MS` | 5 s | `src/server.js` | Criterion 9, open question 18 |
| `PRE_HELLO_PER_ORIGIN` / `PRE_HELLO_TOTAL` | 32 / 512 | `src/server.js` | Sockets still waiting for hello |
| `UNPAIRED_PER_ORIGIN` / `UNPAIRED_TOTAL` | 32 / 128 | `src/server.js` | Sockets past hello without a valid token (open question 2: 20 tabs of one app fit) |
| `UNPAIRED_MAX_FRAMES` / `UNPAIRED_MAX_BYTES` | 8 / 1 MiB | `src/server.js` | What an unpaired connection may send in all, so large frames cannot stall Tuin (criterion 13). A 0.1.0 app may call `newConversation()` before pairing, so 8 leaves room. |
| `PAIRED_FRAMES_PER_SECOND` | 100 | `src/server.js` | Frame budget of a paired connection (criterion 13) |
| `END_TIMEOUT_MS` | 5 s | `client/index.js` | How long `endPairing()` waits for Tuin |

## Protocol
Permanent once released (open question 5). Everything else reuses what a 0.1.0 client already handles.

| Addition or reuse | Where | Meaning |
| --- | --- | --- |
| New: `hello.end: true` | page → Tuin | "End my pairing": Tuin removes the pairing if the hello's token is valid for this origin and name, answers `unpaired`, and closes. It prints nothing and issues no code. |
| New: `Status.DISCONNECTED = 'disconnected'` | client | The app ended its pairing; the client does not reconnect until `connect()`. |
| Reused: `error` with `busy` | Tuin → page | A connection refused by a limit, sent before the close so a 0.1.0 client does not show "Tuin is not running". |
| Reused: `error` with `bad-code` | Tuin → page | Wrong code, origin locked, or pairing paused; the message says when to try again. |
| Reused: `done` with `not-paired` | Tuin → page | A turn refused or cancelled because the pairing ended, expired, or was replaced in another tab. |
| Reused: `unpaired` | Tuin → page | The pairing no longer exists; also the answer to `hello.end`. |

## Files
| Path | Create or modify | Responsibility |
| --- | --- | --- |
| `package.json` | modify | `test` script |
| `CLAUDE.md` | create | The repo's commands and rules, for people and agents |
| `src/registry.js` | modify | Pairing records: last use, expiry, migration of 0.1.x records, file lock, token-checked removal, list fields. Produces `Registry`, `PAIRING_TTL_MS`, `TOUCH_INTERVAL_MS`. |
| `test/registry.test.js` | create | Unit tests of the registry |
| `src/pairing.js` | modify (rewrite) | `PairingGate`: a code per app, per-origin locks, machine-wide cap. `RequestAnnouncer`: terminal rate limit. |
| `test/pairing.test.js` | create | Unit tests of the gate and the announcer |
| `client/protocol.js` | modify | `Status.DISCONNECTED`; the `hello.end` field in the header comment |
| `client/index.js` | modify | `endPairing()`, the end-pending marker, no reconnect after ending, no wiping a newer token |
| `client/pairing-dialog.js` | modify | The `disconnected` view |
| `test/client.test.js` | create | Unit tests of the client against a fake socket |
| `src/server.js` | modify | Admission by hello, limits, frame budgets, per-app codes, expiry, end-pairing, stale-token turns, `pendingRequests()` |
| `test/helpers.js` | create | Starts a test bridge and opens `ws` connections with a chosen origin |
| `test/fixtures/fake-claude.js` | create (executable) | Stand-in for `claude`: prints stream-json for the prompt |
| `test/fixtures/client-0.1/index.js`, `test/fixtures/client-0.1/protocol.js` | create | The 0.1.0 client, copied from `main` |
| `test/server.test.js` | create | Integration tests of the server |
| `bin/tuin.js` | modify | `tuin list` last-used column, Enter lists pending codes, startup lines |
| `test/cli.test.js` | create | The CLI as a child process |
| `README.md` | modify | Pairing, limits, expiry, `tuin list`, `endPairing()` |

## Tasks
| # | Task | Wave | Consumes | Kind |
| --- | --- | --- | --- | --- |
| 1 | [Registry and test setup](task-1-registry.md) | 1 | — | judgement |
| 2 | [Pairing gate and announcer](task-2-pairing-gate.md) | 1 | — | judgement |
| 3 | [Browser client: end pairing](task-3-client.md) | 1 | — | judgement |
| 4 | [Server](task-4-server.md) | 2 | tasks 1, 2, 3 | judgement |
| 5 | [CLI and README](task-5-cli-readme.md) | 3 | tasks 1, 4 | judgement |

## Integration
`npm test` runs every layer. The integration tests are `test/server.test.js` (task 4) and `test/cli.test.js` (task 5). Each test starts its own bridge on port 0 with its own temp `TUIN_HOME`, so files run in parallel without sharing state.

## Criteria coverage
| Criterion | Task | Test that proves it |
| --- | --- | --- |
| 1 B pairs while A is locked | 2, 4 | pairing: "a locked origin does not stop another origin"; server: "origin B pairs while origin A is locked" |
| 2 Locked A refused, told when | 2, 4 | pairing: "locked verify returns retryInMs"; server: "locked origin gets bad-code with seconds to wait" |
| 3 Paired page ready while A locked | 4 | server: "a paired page is ready while another origin is locked" |
| 4 Machine-wide cap and pause | 2, 4 | pairing: "one origin alone never reaches the pause", "wrong codes from three origins pause pairing"; server: "the terminal says pairing is paused" |
| 5 A's lock or pairing leaves B's code | 2 | pairing: "another origin's lock or pairing does not change a code" |
| 6 Per-origin unpaired limit | 4 | server: "one origin over its unpaired limit is refused, another origin still pairs" |
| 7 Paired turns run at the limit | 4 | server: "a paired page's turn runs while the unpaired limit is full" |
| 8 Valid token ready at the limit | 4 | server: "a page with a valid token is ready while the unpaired limit is full" |
| 9 No hello closes | 4 | server: "a connection with no hello is closed after the timeout" |
| 10 Once per code | 2, 4 | pairing: "codeFor is fresh once per code"; server: "repeated hellos print one request per code" |
| 11 Requests per minute | 2 | pairing: "the announcer holds back past the limit and reports the count" |
| 12 0.1.0 client not told "not running" | 4 | server: "a 0.1.0 client refused by a limit does not show not-running" |
| 13 Turn starts within 2 s under flood | 4 | server: "a paired turn starts within 2 seconds while other pages flood" |
| 14 Each request with its code, name, origin | 4 | server: "two pages asking each get their own line and code" |
| 15 Code bound to origin and name | 2, 4 | pairing: "a code works only for its own app"; server: "another origin or name sending A's code is refused and A's code still works" |
| 16 Single use, expires | 2 | pairing: "a code works once", "a code expires after CODE_TTL_MS" |
| 17 Code without reload | 4, 5 | server: "a page unpaired on an open connection is given a code"; cli: "Enter lists pending codes" |
| 18 Lapsed pairing refused | 1, 4 | registry: "check returns expired after the TTL and removes it"; server: "an expired pairing gets pair-required and a code", "a turn on a lapsed pairing is refused" |
| 19 Used pairing ready | 1, 4 | registry: "touch keeps a pairing alive"; server: "a pairing used within the TTL is ready" |
| 20 `tuin list` last used | 1, 5 | registry: "list returns lastUsedAt and activeSince"; cli: "list shows last use" |
| 21 0.1.x pairings count from upgrade | 1, 5 | registry: "prepare dates 0.1.x records from now"; cli: "list shows not used since the upgrade" |
| 22 Expired removed | 1 | registry: "check returns expired after the TTL and removes it", "prepare removes expired records" |
| 23 End pairing refuses the token | 1, 4 | registry: "endPairing removes a matching token"; server: "hello.end removes the pairing and the token is refused after" |
| 24 Wrong token removes nothing | 1, 4 | registry: "endPairing with another token removes nothing"; server: "hello.end with a wrong token or another name removes nothing" |
| 25 One client call, documented | 3, 5 | client: "endPairing ends, forgets the token and resolves ended"; README checked in the smoke test |
| 26 Unreachable: says so, keeps token | 3 | client: "endPairing with Tuin unreachable keeps the token and resolves not ended" |
| 27 No re-pair after ending | 3, 4 | client: "after endPairing the client does not reconnect until connect"; server: "hello.end prints no pairing request" |
| 28 README | 5 | Not automatable: prose. Checked in the smoke test against the list in task 5. |
| Edge: lock and restart | 2 | pairing: locks live in memory only (a new gate has no locks) |
| Edge: idle tab past expiry | 4 | server: "a turn on a lapsed pairing is refused" |
| Edge: other tab after disconnect, 0.1.0 too | 4 | server: "after one tab ends the pairing, a 0.1.0 tab's next turn ends with not-paired" |
| Edge: end while a turn runs | 4 | server: "ending a pairing cancels its running turn with not-paired" |
| Edge: `tuin unpair` sticks | 1 | registry: "touch after remove does not bring a record back", "a held lock makes a write wait" |
| Open question 8: tabs re-pair | 3, 4 | client: "unpaired does not remove a token it did not send"; server: "a turn with a replaced token gets not-paired and no unpaired frame" |
