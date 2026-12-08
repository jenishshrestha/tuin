# Task 5: CLI and README

**Delivers:**
- 17 and open question 10: the user can get any waiting page's code from the terminal, without reloading the page, by pressing Enter. This works even while requests are held back.
- 20: `tuin list` shows when each pairing was last used.
- 21: a pairing made before this release is listed as not used since the upgrade.
- 25 and 28: the README describes:
  - codes per page;
  - locks per origin and the machine-wide pause;
  - the connection limits;
  - expiry;
  - the last-used column of `tuin list`;
  - `endPairing()`.

**Owns:** `bin/tuin.js`, `test/cli.test.js`, `README.md`
**Consumes:**
- From task 1: `Registry#list()` entries `{ id, name, origin, pairedAt, activeSince, lastUsedAt, expired }` in `src/registry.js`. `issueToken` writes `activeSince` equal to `pairedAt`; `prepare` sets `activeSince` later than `pairedAt` for a 0.1.x record; an unprepared 0.1.x record has no `activeSince`.
- From task 4: `startBridge(...)` returns `{ port, close, pendingRequests }`, where `pendingRequests()` gives `[{ projectId, origin, name, code, expiresAt }]` with `origin` and `name` already cleaned (`src/server.js`).
- From task 3: `client.endPairing()` → `Promise<{ ended, reason? }>` and `Status.DISCONNECTED`, for the README.

**Produces:** none
**Kind:** judgement

## `bin/tuin.js`
- **`list()`** prints one line per pairing: `${id}  ${name}  ${origin}  ${use}`. Dates are the first 10 characters of the ISO string. `${use}` is:
  - `last used ${date}` when `lastUsedAt` is set;
  - otherwise `not used since paired ${date of pairedAt}` when `activeSince === pairedAt`;
  - otherwise `not used since the upgrade on ${date of activeSince}` when `activeSince` is set;
  - otherwise `not used since the upgrade`.

  Append `, expired` when `expired` is true. `No paired projects.` stays (`bin/tuin.js:74-77`).
- **`start()`.** After the header and the agent line, set `started = true` and print `Pages that ask to pair show here, each with its own code. Press Enter to list every pending code.` Then flush the early lines, as today (`bin/tuin.js:59-60`).
- **Enter.** Then read `process.stdin` with `readline.createInterface({ input: process.stdin })` from `node:readline`. On each `line` event, print every pending request, one per line, as ``${code}  "${name}"  ${origin}  (expires in ${minutes} min)``, with minutes = `Math.max(1, Math.ceil((expiresAt - Date.now()) / 60000))`. Print at most 20, then `…and ${n} more.` With none, print `No page is waiting for a code.` If stdin is closed or not readable, nothing happens; the bridge runs on.
- The `SIGINT` handler (`bin/tuin.js:62-65`) also closes the readline interface.

## `README.md`
Change these, keeping the README's voice: short sentences, second person, no marketing.
- **"One turn" diagram** (`README.md:43`): the note becomes `Each page that asks gets its own 6-digit code<br/>(single use, valid 5 minutes)`. The terminal line (`README.md:48`) shows the code next to the page's name and address.
- **Install and run** (`README.md:82`): `start` no longer prints a code. Codes appear when a page asks, and Enter lists the waiting ones.
- **Pair a page** (`README.md:84-91`), rewritten:
  - the terminal shows each asking page's name, address and its own code;
  - a code works only for that page;
  - repeated requests show once per code, and at most 6 a minute (with how many were held back);
  - several tabs of one app pair with one code.
  - Locks: five wrong codes lock that page's address only, for 30 seconds and then longer, up to 15 minutes. A page that keeps guessing is locked for the rest of the hour. Wrong codes from many addresses (20 an hour in all) pause pairing for everyone until the hour has passed, and the terminal says so. Keep the advice to close a page that is guessing.
  - Limits: up to 32 pages per address and 128 in all may wait for a code, and a connection that says nothing for 5 seconds is closed. A page over a limit shows "Connecting…" and retries.
- **New section "Pairings lapse"**, after Pair a page:
  - a pairing that has not run a turn for 30 days is removed, and its page asks for a code again;
  - `tuin list` shows when each was last used;
  - pairings made with Tuin 0.1.x count from the first start of this version.
- **Unpair** (`README.md:93-98`): the `tuin list` output now has a last-used column.
- **Add it to your web app** (`README.md:105-131`): add an `endPairing()` example for a Disconnect button and sign-out:
  ```js
  const { ended, reason } = await client.endPairing();
  // ended: Tuin no longer accepts this page's pairing, and the stored token is gone.
  // reason 'unreachable': Tuin was not running. The token is kept, and the pairing is
  //   ended the next time this page connects to Tuin.
  // reason 'unsupported': the user's Tuin (0.1.x) cannot end pairings. The token is
  //   forgotten; ask the user to run `tuin unpair` or update Tuin.
  ```
  Then one sentence on `disconnected`: after `endPairing()` the status is `'disconnected'`, and the client stays disconnected until the app calls `connect()`.
- **Protocol** (`README.md:133-134`): one sentence naming the two additions, `hello.end` and the `disconnected` status, and saying that nothing from 0.1.0 changed meaning.
- **Security model** (`README.md:136-146`): replace the pairing bullet (`README.md:139`) with one covering:
  - codes bound to one page's address and name;
  - per-address locks and the machine-wide cap on wrong codes;
  - the connection and message limits;
  - 30-day expiry;
  - pages ending their own pairing;
  - tokens still stored as SHA-256 hashes in a file with mode 0600.

  Add one bullet: other programs on this computer can claim any address, so they can still hold up pairing, as before.

## Steps
- [ ] Step 1: write the failing tests in `test/cli.test.js`, running `bin/tuin.js` with `child_process.spawn(process.execPath, [binPath, ...args], { env: { ...process.env, TUIN_HOME: tempDir } })`.
  - "list shows last use": write `projects.json` by hand in `TUIN_HOME` with three records, using dates relative to `Date.now()`:
    - one with `lastUsedAt` two days ago;
    - one with `activeSince === pairedAt` and `lastUsedAt: null`;
    - one 0.1.x record with no `activeSince`.

    `tuin list` prints lines containing `last used <that date>`, `not used since paired`, and `not used since the upgrade`.
  - "list marks expired pairings": a record whose `lastUsedAt` and `activeSince` are 40 days ago is printed with `, expired`.
  - "Enter lists pending codes": spawn `start --port 0`. Read stdout until a line matches `/Listening on http:\/\/127\.0\.0\.1:(\d+)/` and the line `Press Enter to list every pending code.` has appeared. Connect with `ws` from `https://a.test`, send hello for "Notes", and wait for `pair-required`. Write `'\n'` to the child's stdin. Stdout then gets a line matching `/^\d{6}  "Notes"  https:\/\/a\.test  \(expires in \d+ min\)$/`. Stop the child with `SIGINT` in `t.after`.
  - "Enter with nothing pending": the same start, then `'\n'` prints `No page is waiting for a code.`
- [ ] Step 2: run it: `node --test test/cli.test.js`. Expected: FAIL. `list` prints no use column, and Enter prints nothing.
- [ ] Step 3: implement `bin/tuin.js` as above, then edit `README.md` as above.
- [ ] Step 4: run `npm test`. Expected: PASS for every file. Then read the README diff against the list above: every item is present, and nothing still says that one code serves every page, or that five wrong codes from any pages lock all pairing.
- [ ] Commit message: `feat: last use in tuin list, Enter lists pending codes; docs: pairing, limits, expiry, endPairing`
