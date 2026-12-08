# Task 4: Server

**Delivers:**
- 1–4: per-origin locks, the machine-wide pause, and what the page and the terminal are told. The rules live in task 2's gate; this task wires them in and words the messages.
- 3: an already paired page connecting while another origin is locked is ready.
- 6: one origin over its unpaired limit is refused, and other origins can still connect and pair.
- 7: a paired page's turns run while other origins fill the unpaired limit.
- 8: with the unpaired limit reached, a page with a valid token is ready.
- 9: a connection with no hello within 5 s is closed.
- 10: repeated hellos from one asking page print its request once per code.
- 12: a 0.1.0 client refused by a limit is not told that Tuin is not running.
- 13: with other pages sending frames as fast as they can on every connection they are allowed, a paired page's turn starts within 2 s. Measured to the moment Tuin starts the agent (open question 16).
- 14: each asking page gets its own terminal lines: the code, the app's name and the origin.
- 15: a code sent from another origin or another app name is refused, and the code stays valid for its own page.
- 17: a page moved to pair-required on an open connection is given a code, which the user can always list (open question 10).
- 18: a pairing with no turn for 30 days is refused when its page connects or starts a turn; the page is asked to pair again and a code is shown.
- 19: a turn records use, and a pairing used within 30 days is ready.
- 23: `hello.end` with the page's own token ends its pairing; the token is refused from then on.
- 24: `hello.end` with no token, a wrong token, or another app name removes nothing.
- 27 (server side): `hello.end` prints no pairing request and issues no code.
- Edge cases:
  - after one tab ends the pairing, another tab's next turn ends with `not-paired`, in 0.1.0 clients too;
  - ending a pairing cancels a running turn of that app with `not-paired`;
  - an idle tab past the expiry is refused on its next turn.
- Open question 8: a turn sent with a token replaced in another tab gets `not-paired` and no `unpaired` frame, so a 0.1.0 tab does not wipe the new token. Pairing one tab also pairs the app's other tabs that are waiting for a code.

**Owns:** `src/server.js`, `test/helpers.js`, `test/fixtures/fake-claude.js`, `test/fixtures/client-0.1/index.js`, `test/fixtures/client-0.1/protocol.js`, `test/server.test.js`
**Consumes:**
- From task 1: `Registry` (`check`, `issueToken`, `touch`, `endPairing`, `prepare`) and `PAIRING_TTL_MS`, in `src/registry.js`.
- From task 2: `PairingGate`, `RequestAnnouncer` and `CODE_TTL_MS`, in `src/pairing.js`.
- From task 3: the `hello.end` meaning, and `Status` (unchanged values used by the 0.1.0 fixture), in `client/protocol.js`.

**Produces:** for task 5:
- `startBridge({ port, home, claudeBin, env, log, version, now = Date.now, helloTimeoutMs = HELLO_TIMEOUT_MS })` returns `{ port, close, pendingRequests }`.
- `pendingRequests()` returns `[{ projectId, origin, name, code, expiresAt }]`, oldest first, with `origin` and `name` passed through `clean()`.
- `currentCode` is removed; nothing in the repo calls it (`grep -rn currentCode bin src client` finds only `src/server.js:485`).
- Exported constants: `HELLO_TIMEOUT_MS`, `PRE_HELLO_PER_ORIGIN`, `PRE_HELLO_TOTAL`, `UNPAIRED_PER_ORIGIN`, `UNPAIRED_TOTAL`, `UNPAIRED_MAX_FRAMES`, `UNPAIRED_MAX_BYTES`, `PAIRED_FRAMES_PER_SECOND`, with the values in the plan README's Decided numbers.

**Kind:** judgement

## Wiring at start
- `const registry = new Registry(p.registry, { now })`, then `registry.prepare()` once (criterion 21's migration and the expiry sweep).
- `PairingGate` gets `now`, plus `onLock` and `onPause` callbacks that log these lines:
  - `Too many wrong pairing codes from ${clean(origin)}: it is locked for ${s} seconds.`
  - `Wrong pairing codes are coming from many pages: pairing is paused for ${s} seconds. If you did not mistype a code, a page you have open is guessing: close it.`
- `RequestAnnouncer` gets `{ log, now }`.
- No code is printed at start; no code exists until a page asks.
- The existing 15 s interval (`src/server.js:83-84`) now runs `refreshCodes()`:
  1. `gate.expire()`.
  2. Every tab that is waiting (hello done, not ready, not an end hello) is offered a code, in connection order.
  3. `announcer.flush()`.

## Admission (criteria 6–9, 12)
All refusals are sent as a frame, then the socket is closed, so a 0.1.0 client has received a frame and reports `connecting`, not `not-running` (`client/index.js:239-247`). The HTTP upgrade itself refuses only what it refuses today (`src/server.js:440-448`).
- **On `connection`**, before hello:
  - If the origin already has `PRE_HELLO_PER_ORIGIN` sockets without hello, or all origins together have `PRE_HELLO_TOTAL`, send `error` `busy` with `Too many pages are connecting to Tuin. Try again shortly.` and close.
  - Otherwise start a `helloTimeoutMs` timer (`unref()`) that closes the socket. Hello clears it.
- **On hello**, after `validateProject` (unchanged):
  - With `frame.end === true`: see Ending below.
  - With `registry.check(projectId, token) === 'ok'`: ready, as today (`src/server.js:227-230`). No limit applies, which gives criteria 3 and 8.
  - Anything else makes the tab unpaired. If its origin already has `UNPAIRED_PER_ORIGIN` unpaired tabs, or all origins together have `UNPAIRED_TOTAL`, send `error` `busy` with `Too many pages are waiting to pair with Tuin. Close some of them and try again.` and close. Otherwise mark the tab waiting, send `pair-required`, and offer it a code.
- **Frame budget**, counted in the `ws` `message` handler before parsing:
  - An unpaired tab (hello not yet answered `ready`) may send `UNPAIRED_MAX_FRAMES` frames and `UNPAIRED_MAX_BYTES` bytes in all; the next frame closes it.
  - A ready tab has a bucket of `PAIRED_FRAMES_PER_SECOND` frames, refilled at that rate; an empty bucket closes it.
  - `maxPayload` stays `MAX_BODY` (`src/server.js:352`).

## Codes and the terminal (criteria 10, 14, 15, 17)
- **Offering a code to a tab:**
  - Call `gate.codeFor(projectId, { origin, name })`.
  - If it returns `fresh: true`, call `announcer.announce` with these two lines:
    - `Pairing request from ${clean(origin)}: "${clean(name)}" (project ${projectId}).`
    - `Pairing code for "${clean(name)}" at ${clean(origin)}: ${code} (valid 5 minutes, single use). Enter it in that page.`
  - If it returns `fresh: false` or `null`, print nothing. With `null`, another app on the same origin holds the slot; `refreshCodes` offers it again later (open question 7).
- Closing a tab does not release its code: a wrong code closes the socket and the page reconnects expecting the same code.
- **On `pair`**, call `gate.verify(projectId, origin, frame.code)`.
  - **Success:**
    - `registry.issueToken`, reset the session, and send `paired` and `ready`, as today (`src/server.js:255-260`).
    - Every other waiting tab with the same project id also gets that token, `paired` and `ready`.
    - Then offer codes to waiting tabs of the same origin.
  - **Failure:** send `error` `bad-code` and close, as today (`src/server.js:243-253`), with these messages (`${s}` is `Math.ceil(retryInMs / 1000)`):
    - `'locked'`, or `'wrong'` with `retryInMs > 0`: `Too many wrong codes from this page: pairing is locked for ${s} seconds. Then use the code shown for this page in the Tuin terminal.`
    - `'paused'`: `Pairing is paused for ${s} seconds because many pages sent wrong codes. Then use the code shown for this page in the Tuin terminal.`
    - `'wrong'` or `'no-code'`: `That code is wrong or expired. Use the code shown for this page in the Tuin terminal.`

## Turns (criteria 18, 19, edge cases, open question 8)
- In `onChat`, replace `registry.verifyToken` (`src/server.js:268-273`) with `registry.check(projectId, tab.token)`:
  - `'ok'`: the busy check, then `registry.touch(projectId)`, then `startTurn`, as today.
  - `'mismatch'`: set `tab.ready = false` and send `done` `{ ok: false, error: { code: 'not-paired', message: 'This app was paired again in another tab or window. Reload this page.' } }`. Send no `unpaired` frame.
  - `'missing'` or `'expired'`: set `tab.ready = false`, reset the session, send that `done` with the message `This page is no longer paired with Tuin. Enter the code shown for it in the Tuin terminal.`, then send `unpaired`. Mark the tab waiting and offer it a code.
- Every `done` above carries the chat frame's `id`, so a 0.1.0 client's `send()` settles (`client/index.js:166-175`).

## Ending (criteria 23, 24, 27, edge case)
- A hello with `end: true`, after `validateProject`:
  - `registry.endPairing(projectId, token)`. If that returns `true` and the project has a running turn: cancel it, and send its tab `done` `{ ok: false, error: { code: 'not-paired', message: 'The pairing was ended.' } }`. Reset the session either way.
  - Then send `unpaired`, whether or not anything was removed, and close.
  - This path never offers a code, never logs, and is not counted against the unpaired limits.
- Other ready tabs of that app are not told now. Their next turn takes the `'missing'` path above.

## `pendingRequests()`
`gate.pending()`, with `clean()` applied to `origin` and `name`.

## Test harness
- `test/fixtures/fake-claude.js`, executable (`chmod +x`), first line `#!/usr/bin/env node`. It reads all of stdin, then writes one JSON object per line:
  1. `{ "type": "system", "subtype": "init", "session_id": "fake-session" }`
  2. `{ "type": "stream_event", "event": { "type": "content_block_delta", "delta": { "type": "text_delta", "text": "echo: <prompt>" } } }`
  3. If the prompt starts with `wait:<ms>`, it waits that long.
  4. `{ "type": "result", "is_error": false, "result": "echo: <prompt>" }`

  These shapes are what `parseClaudeLine` reads (`src/agents/claude.js:43-66`). `runClaudeTurn` spawns the bin with `spawn(bin, args, …)` (`src/agents/claude.js:131`), so an absolute path to an executable script works. `env` is passed through `agentEnv`, which keeps `node`'s folder on `PATH` (`src/agents/claude.js:99-111`).
- `test/fixtures/client-0.1/`: the 0.1.0 client, unchanged, written with `git show main:client/index.js > test/fixtures/client-0.1/index.js` and `git show main:client/protocol.js > test/fixtures/client-0.1/protocol.js`.
- `test/helpers.js` exports:
  - `startTestBridge({ now, helloTimeoutMs } = {})` → `{ bridge, port, home, logs, close }`. It uses a temp home from `fs.mkdtempSync`, `port: 0`, `claudeBin` = the absolute path of `fake-claude.js`, and `log` pushing into `logs`.
  - `connect(port, origin)` → a connection with `ws`, `frames`, `next(type, ms = 2000)` (resolves with the next frame of that type, or rejects on timeout), `send(obj)` and `closed` (a promise). Open it with `new WebSocket(url, { origin })` from `ws`; the `origin` option sets the `Origin` header (verified in `node_modules/ws/lib/websocket.js:818-822`, ws 8.23.1).
  - `hello(conn, name, extra = {})` sends `{ t: 'hello', v: 1, project: { name, tools: [] }, ...extra }`.
  - `pairPage({ port, bridge }, origin, name)` → `{ conn, token, projectId }`: connect, hello, `pair-required`, take the code from `bridge.pendingRequests()` by `projectIdFor(origin, name)` from `src/registry.js`, `pair`, `paired`, `ready`.
  - `oldClient(port, origin, storage)`: the 0.1.0 `createBridgeClient` with `reconnect: false` and a `WebSocketImpl` class extending `ws`'s `WebSocket` that passes `{ origin }`.

## Steps
- [ ] Step 1: write the harness and the failing tests in `test/server.test.js`. Each test starts its own bridge and closes it in `t.after`. Where time must pass, pass `now: () => clock` and move `clock`; the gate and registry read it.
  - "origin B pairs while origin A is locked": A asks and sends five wrong codes, each on a new connection after the previous close. B pairs with `pairPage` (criterion 1).
  - "locked origin gets bad-code with seconds to wait": A's correct code then gives `error.code === 'bad-code'` and a message matching `/locked for \d+ seconds/` (criterion 2).
  - "a paired page is ready while another origin is locked": pair C, lock A, then C reconnects with its token and gets `ready` (criterion 3).
  - "the terminal says pairing is paused": three origins send wrong codes in turn, moving `clock` past each 30 s lock, until the 20th wrong code (8 + 8 + 4). `logs` has a line matching `/pairing is paused for \d+ seconds/`. A fourth origin's correct code gets a `bad-code` message matching `/paused/` (criterion 4).
  - "one origin over its unpaired limit is refused, another origin still pairs": `UNPAIRED_PER_ORIGIN` hellos from A stay open. One more gets `error.code === 'busy'` and closes. The first ones are still `OPEN`, and B pairs (criterion 6).
  - "a page with a valid token is ready while the unpaired limit is full": pair P, then fill `UNPAIRED_TOTAL` from 32 origins × 4 hellos. P reconnects with its token and gets `ready` (criterion 8).
  - "a paired page's turn runs while the unpaired limit is full": same setup; P's `chat` gets `done` with `ok === true` (criterion 7).
  - "a connection with no hello is closed after the timeout": with `helloTimeoutMs: 200`, a silent connection is closed within 1 s (criterion 9).
  - "repeated hellos print one request per code": three connections from the same origin and name. `logs` has exactly one line containing `Pairing code for "Notes"`. After `clock += CODE_TTL_MS`, a fourth hello prints a second one: the old code is no longer live, so the gate issues a fresh one (criterion 10).
  - "a 0.1.0 client refused by a limit does not show not-running": fill A's unpaired limit. `oldClient(...).connect()` from A resolves `'connecting'`, and its `onStatus` never saw `'not-running'` (criterion 12).
  - "a paired turn starts within 2 seconds while other pages flood": pair P. Twenty origins run loops that open connections up to the allowed count, send hello, then send `{ t: 'chat', id: 'x', text: 'x' }` frames as fast as possible until closed, and reconnect. After 500 ms of this, P sends `chat`, and the first `delta` arrives in under 2000 ms (criterion 13).
  - "two pages asking each get their own line and code": `https://a.test` "Notes" and `https://b.test` "Tasks" each have a `Pairing code for` line naming their own name and origin. `pendingRequests()` has two entries with different codes (criterion 14).
  - "another origin or name sending A's code is refused and A's code still works": B sends A's code: `bad-code`. Origin A with name "Other" sends it: `bad-code`. A sends it: `paired` (criterion 15).
  - "a page unpaired on an open connection is given a code": pair P, remove its record with `new Registry(path.join(home, 'projects.json')).remove(id)`. P's `chat` gets `done` with `not-paired`, then `unpaired`. `pendingRequests()` has P's project, and `logs` has a new code line for it (criterion 17).
  - "an expired pairing gets pair-required and a code": pair P, `clock += PAIRING_TTL_MS + 1`, reconnect with the token: `pair-required`. `projects.json` has no key for P, and `pendingRequests()` has P (criteria 18, 22).
  - "a turn on a lapsed pairing is refused": P stays connected past the TTL; its `chat` gets `done` `not-paired`, then `unpaired` (criterion 18, edge case).
  - "a pairing used within the TTL is ready": pair at `t0`, `chat` at `t0 + PAIRING_TTL_MS - 3_600_000`, move to `t0 + PAIRING_TTL_MS + 3_600_000`, reconnect: `ready` (criterion 19).
  - "hello.end removes the pairing and the token is refused after": a new connection sends hello with `token` and `end: true`: it gets `unpaired`, then closes. A further hello with that token gets `pair-required` (criterion 23).
  - "hello.end with a wrong token or another name removes nothing": an end hello with a wrong token, then one with the right token under name "Other", both get `unpaired`. P reconnects with its token: `ready` (criterion 24).
  - "hello.end prints no pairing request": the number of `Pairing request` lines in `logs` is unchanged, and `pendingRequests()` has nothing for that project (criterion 27).
  - "after one tab ends the pairing, a 0.1.0 tab's next turn ends with not-paired": a 0.1.0 client paired in a `Map` storage is `ready`. A raw connection sends the end hello. The old client's `send('hi')` resolves `ok === false` with `error.code === 'not-paired'`, and its status becomes `'pair-required'` (edge case).
  - "ending a pairing cancels its running turn with not-paired": P sends `chat` `wait:3000` and its first `delta` arrives. An end hello for P follows; P gets `done` with `not-paired` within 1000 ms (edge case).
  - "a turn with a replaced token gets not-paired and no unpaired frame": tab 1 is paired. Tab 2, same origin and name, sends hello without a token and pairs with the new code. Tab 1's `chat` gets `done` `not-paired`, and no `unpaired` frame arrives within 300 ms (open question 8).
  - "pairing one tab pairs the other waiting tabs of the app": two tabs of the same app wait. One pairs, and the other receives `paired` with the same token, then `ready` (open question 8).
- [ ] Step 2: run it: `node --test test/server.test.js`. Expected: FAIL. The first failures are on `pendingRequests` not being a function, or on the per-app code lines.
- [ ] Step 3: implement `src/server.js` to the behaviour above. Keep everything not named here as it is: turns, tool routing, the MCP route, Host and Origin checks, `clean()`, and the system prompt.
- [ ] Step 4: run `npm test`. Expected: PASS for every file in `test/`.
- [ ] Commit message: `feat: per-app pairing codes, connection limits, expiry and ending a pairing in the server`
