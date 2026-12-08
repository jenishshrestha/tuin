# Task 3: Browser client: end pairing

**Delivers:**
- 25: the client offers one call that ends the pairing and forgets the stored token. Task 5 documents it.
- 26: when Tuin cannot be reached, the call says the pairing was not ended in Tuin, and the client keeps the stored token so a later attempt can end it.
- 27: after a page ends its pairing, the client does not ask Tuin to pair again until the app calls `connect()`.
- Open question 11: against a Tuin too old to end pairings, the client still forgets the token, and the call says the pairing was not ended there.
- Open question 12: an end that did not reach Tuin is finished the next time the app reaches Tuin, and the page must then pair with a code.
- Open question 13: ending a pairing Tuin has already ended reports success and forgets the token.
- Open question 14: after ending, the dialog says the page is disconnected and shows no code box.
- Open question 8: an `unpaired` frame never removes a token that this connection did not send, so one tab's refusal cannot wipe the token another tab just saved.

**Owns:** `client/protocol.js`, `client/index.js`, `client/pairing-dialog.js`, `test/client.test.js`
**Consumes:** none
**Produces:**
- In `client/protocol.js`, for tasks 4 and 5: `Status.DISCONNECTED = 'disconnected'`. The header comment's hello line becomes `hello { t, v, project: {…}, token?, end? }`, with the line `//   end: true asks Tuin to end this page's pairing; Tuin answers unpaired and closes.`
- In `client/index.js`, for task 5's README: `client.endPairing()` → `Promise<{ ended: boolean, reason?: 'unreachable' | 'unsupported' }>`, and the new `createBridgeClient` option `endTimeoutMs` (default `END_TIMEOUT_MS = 5000`, not exported).

**Kind:** judgement

## Rules for this task
- `client/` keeps no Node imports (`client/index.js:1-2`).
- Nothing existing is removed or renamed. Every existing call, status, frame and error code keeps its meaning.
- The stored token key stays `'tuin:token:' + name` (`client/index.js:32`). The end marker is a second key, `'tuin:end:' + name`, holding `'1'`. Every storage access stays in `try`/`catch`, as today (`client/index.js:121-125`).

## Behaviour
- **The token a connection sent.** Remember the token each connection put in its hello (or `null`). On `unpaired`, remove the stored token only if the stored value still equals that token. Then set `pair-required`, as today.
- **`endPairing()`.**
  - A second call while one is running returns the same promise.
  - Set an `ending` flag so the client does not reconnect on its own (`scheduleReconnect`, `client/index.js:88-95`), and clear any reconnect timer. The status becomes `disconnected` at once and stays there.
  - With no stored token: remove the marker, close any socket, and resolve `{ ended: true }` without connecting.
  - Otherwise: write the marker, and close the current socket. Turns in flight resolve `{ ok: false, error: { code: 'not-paired', message: 'The pairing was ended.' } }`, and a waiting `pair()` rejects with `not-paired`. Then open a new socket whose hello carries the stored token and `end: true`. That socket settles the call on the first of:
    - `unpaired`: remove the token and the marker; resolve `{ ended: true }`.
    - `pair-required` (an old Tuin, token already invalid): remove both; resolve `{ ended: true }`.
    - `ready` (an old Tuin that ignored `end`): remove both; resolve `{ ended: false, reason: 'unsupported' }`.
    - the socket closing first, the constructor throwing, or `endTimeoutMs` passing: keep both; resolve `{ ended: false, reason: 'unreachable' }`.
  - Close the end socket in every case. On this end socket, no frame changes the status.
  - After `close()`, `endPairing()` writes the marker if a token is stored and resolves `{ ended: false, reason: 'unreachable' }` without connecting.
- **`connect()` after ending.** It clears the `ending` flag and opens as today. Whenever a socket opens while the marker is stored, its hello carries the token and `end: true`. On `unpaired`, `pair-required` or `ready`, remove the token and the marker, close that socket, and open a normal one at once; its hello has no token, so Tuin answers `pair-required`. If Tuin cannot be reached, the usual `not-running` path and reconnect apply, and the marker stays for the next attempt.
- **Settled statuses.** Add `Status.DISCONNECTED` to `SETTLED` (`client/index.js:13`), so `connect()` promises waiting when the app ends its pairing resolve with `'disconnected'`.
- **`send()`** while `disconnected` rejects with `not-paired`, as for any status other than `ready` (`client/index.js:282-286`).
- **Dialog.** `statusView('disconnected')` returns `{ label: 'Disconnected from Tuin.', showCodeInput: false, tone: 'muted' }`. `render` also clears the error line on `disconnected` (`client/pairing-dialog.js:54`).

## Steps
- [ ] Step 1: write the failing tests in `test/client.test.js`. Import `createBridgeClient` from `../client/index.js` and `statusView` from `../client/pairing-dialog.js`.
  - Use a `FakeSocket` class passed as `WebSocketImpl`. It records each instance in a static array, starts with `readyState = 0`, records each sent frame as parsed JSON, and has helpers:
    - `open()` sets `readyState = 1` and calls `onopen`;
    - `receive(frame)` calls `onmessage({ data: JSON.stringify(frame) })`;
    - `close()` sets `readyState = 3` and calls `onclose` once, in a microtask.
  - Use a `Map`-backed `storage` with `getItem` (returning `null` when absent), `setItem` and `removeItem`.
  - `globalThis.crypto.randomUUID` exists on Node 20.
  - For timers, use `t.mock.timers.enable({ apis: ['setTimeout'] })` from `node:test` (MockTimers, Node 20.4 and later).

  Assertions:
  - "endPairing ends, forgets the token and resolves ended": storage token `'t1'`; connect, open socket 0, receive `{ t: 'ready' }`. Call `endPairing()`. Socket 0 is closed and socket 1 is created. After `open()`, socket 1's first sent frame has `t: 'hello'`, `token: 't1'`, `end: true`. Receive `{ t: 'unpaired' }`: the promise resolves `{ ended: true }`, storage has neither key, `client.status === 'disconnected'`, and socket 1 is closed.
  - "a turn in flight when the pairing ends resolves not-paired": `send('hi')` while ready, then `endPairing()`. The turn resolves with `ok === false` and `error.code === 'not-paired'`.
  - "endPairing with Tuin unreachable keeps the token and resolves not ended": socket 1 closes without a frame. The result is `{ ended: false, reason: 'unreachable' }`, storage still has `'t1'` and `'tuin:end:App' === '1'`, and the status is `'disconnected'`.
  - "endPairing gives up after endTimeoutMs": create the client with `endTimeoutMs: 50` and use mock timers. Socket 1 opens and nothing is received. After `tick(50)`, the result is `{ ended: false, reason: 'unreachable' }`.
  - "an old Tuin that answers ready": receive `{ t: 'ready' }` on socket 1. The result is `{ ended: false, reason: 'unsupported' }`, and storage has neither key.
  - "an old Tuin that answers pair-required": the result is `{ ended: true }`, and storage has neither key.
  - "with no stored token endPairing resolves ended without connecting": no new `FakeSocket` is created.
  - "after endPairing the client does not reconnect until connect": with mock timers, end with `unpaired`, then `tick(120_000)`: the socket count does not change. `connect()` creates one socket, whose hello has no `token` and no `end`.
  - "connect after an unreachable end finishes the end first": with the marker and `'t1'` stored, `connect()`. The first socket's hello has `end: true`. Receive `unpaired`: a second socket opens with a hello without `token`. Receive `pair-required`: `connect()` resolves `'pair-required'`, and storage has neither key.
  - "unpaired does not remove a token it did not send": connect with `'t1'` and receive `ready`. Set storage to `'t2'`, then receive `unpaired`: storage is still `'t2'`, and the status is `'pair-required'`.
  - "unpaired removes the token this connection sent": as above, without changing storage: the token is removed.
  - "the dialog shows disconnected without a code box": `statusView('disconnected')` deep-equals `{ label: 'Disconnected from Tuin.', showCodeInput: false, tone: 'muted' }`.
- [ ] Step 2: run it: `node --test test/client.test.js`. Expected: FAIL, because `endPairing` is not a function.
- [ ] Step 3: implement the behaviour in `client/index.js`, `client/protocol.js` and `client/pairing-dialog.js`.
- [ ] Step 4: run it: `node --test test/client.test.js`. Expected: PASS.
- [ ] Commit message: `feat: endPairing() in the browser client`
