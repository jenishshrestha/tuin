**Smoke test — harden-pairing** · local · `http://127.0.0.1:21197`

**Before you start**
- Stop any Tuin already running. Back up your pairings: `cp ~/.tuin/projects.json ~/.tuin/projects.json.bak` (the first start of this build rewrites the file to add last-use dates).
- In this repo, on `feat/harden-pairing`: keep a second terminal open here for `node bin/tuin.js list` and `unpair`.
- OfCourse running locally at its usual address, with its own 0.1.0 copy of the client, already paired with your current Tuin.

**1 · Your old pairing survives the upgrade** — AC 21, 20
```
Go to   second terminal
Do      node bin/tuin.js list · then start Tuin: node bin/tuin.js start · node bin/tuin.js list again
See     before the start: OfCourse "not used since the upgrade"; after it: "not used since the upgrade on <today>"
Other   the Tuin terminal prints no code at start, only "Pages that ask to pair show here, each with its own code. Press Enter to list every pending code."
```

**2 · OfCourse reconnects without a code** — AC 19, 3
```
Go to   OfCourse
Do      reload the page
See     connected, no code asked
Other   the Tuin terminal prints no pairing request
```

**3 · A turn counts as use** — AC 19, 20
```
Go to   OfCourse
Do      ask the AI something · then node bin/tuin.js list
See     the answer arrives; list shows OfCourse "last used <today>"
```

**4 · Unpair while the page is open: the turn ends, a code appears** — AC 17, 14, edge case 3
```
Go to   second terminal, then OfCourse
Do      node bin/tuin.js unpair <OfCourse id> · in OfCourse, ask the AI something
See     the request ends at once with a not-paired message (it does not hang) and the code dialog shows
Other   Tuin terminal: 'Pairing request from <origin>: "<name>" …' and 'Pairing code for "<name>" at <origin>: NNNNNN …'
```

**5 · One line per code, and Enter lists it** — AC 10, 17
```
Go to   OfCourse, then the Tuin terminal
Do      reload OfCourse three times · press Enter in the Tuin terminal
See     no new pairing lines for the reloads; Enter prints 'NNNNNN  "<name>"  <origin>  (expires in N min)'
```

**6 · Wrong codes lock only this page, and say when** — AC 2, 1
```
Go to   OfCourse
Do      enter a wrong code five times · then the right code at once
See     OfCourse: "Too many wrong codes from this page: pairing is locked for N seconds…", also for the right code
Other   Tuin terminal: "Too many wrong pairing codes from <origin>: it is locked for 30 seconds."
```

**7 · Pair with the code** — AC 16
```
Go to   OfCourse
Do      wait out the lock · enter the code from step 4 (press Enter in Tuin if it has scrolled away)
See     OfCourse connects; terminal 'Paired <origin>: "<name>".' · node bin/tuin.js list shows "not used since paired <today>"
```

**8 · The README reads right** — AC 28, 25
```
Go to   README.md
Do      read Pair a page · Pairings lapse · Add it to your web app · Protocol · Security model
See     codes per page, locks per address and the pause, limits, 30-day lapse, the tuin list column, endPairing() with its three outcomes
```

**Changed by the smoke-test fixes**

**9 · A waiting page gets no new codes on its own** — AC 10, 16, 17
```
Go to   Tuin terminal (restart it), then OfCourse
Do      unpair OfCourse and let it wait on its pairing screen for over 5 minutes · press Enter
See     one request and one code while it waits, nothing more; Enter lists a fresh code (the first expired)
Other   entering an expired code is refused, and the page's reconnect prints one fresh code
```

**Changed by the review fixes**

**10 · Enter lists every code, newest first** — AC 17
```
Go to   Tuin terminal
Do      with two or more pages waiting, press Enter
See     every waiting code, newest first; no "…and N more" line
```

**11 · Refusals at a limit are reported** — AC 6, 12
```
Go to   Tuin terminal
Do      (only reproducible with many pages) open more than 32 waiting tabs of one app
See     "Tuin turned away N page(s) at its connection limits in the last minute. If you do not recognise them, close pages you did not open."
```

**No need to click** — AC 1 (another origin pairs during a lock: `origin B pairs while origin A is locked`) · AC 4 (pause from many origins: `wrong codes from three origins pause pairing`, `the terminal says pairing is paused`) · AC 5, 15 (codes per app: pairing and server tests) · AC 6–9, 12, 13 (limits, hello timeout, 0.1.0 client refused, flood: server tests) · AC 11 (6 requests a minute: `the announcer holds back past the limit…`) · AC 18, 22 (30-day lapse, with a moved clock: registry and server tests) · AC 23, 24, 26, 27 and open questions 8, 11–13 (ending a pairing: client and server tests; OfCourse does not call `endPairing()` yet) · under test.

**Needs a decision**
1. Open question 4: should Tuin print a line each time a paired page connects? Yes, a short line per connection; or no, as built.
2. The OfCourse follow-up: OfCourse copies the new `client/` and calls `endPairing()` from Disconnect and sign-out. Track it as its own task, or leave it.
3. The version for this release: 0.2.0 (protocol additions, and `start` no longer prints a code) or 0.1.2. The CLI now reads its version from `package.json` (it said 0.1.0 while 0.1.1 was live), so bumping `package.json` is the only edit.

**Not automated** — carried from the builders
- Task 4's server code was written before its tests, so those tests did not fail first against the new code. The builder broke the server on purpose in four places, and each was caught by a test.
- The flood test opens up to 640 local sockets: fast here, possibly slow on a constrained machine.
- Two client tests use `node:test` mock timers, which need Node 20.4 or later. The runtime still supports Node 18.
- The CLI tests run the real `claude --version`; without `claude` on PATH they take up to 5 s longer.

**Worth a glance** — a turn that calls OfCourse's tools (tool routing is unchanged) · `tuin unpair` while OfCourse is idle · the OfCourse dialog while Tuin is stopped (still "Tuin is not running")

**Build report** — each dispatch as its usage report gave it
| Task | Model | Time | Tokens | Commits |
| --- | --- | --- | --- | --- |
| 1 · Registry and test setup | sonnet | 1m 05s | 32,366 | `8151894` |
| 2 · Pairing gate and announcer | sonnet | 1m 30s | 37,056 | `d2877a5` |
| 3 · Browser client: end pairing | sonnet | 1m 47s | 49,239 | `add903f` |
| 4 · Server | sonnet | 5m 53s | 80,523 | `9ff21b8` |
| 5 · CLI and README | sonnet | 1m 53s | 38,878 | `b7d8b9a` |
| fix: version from package.json | this session | not reported | not reported | `851f048` |
| fix: codes only on demand | sonnet | 0m 27s | 40,077 | `52f7f10` |
| review: branch-reviewer | opus | 8m 56s | 188,959 | — |
| fix: review findings 1–9 | sonnet | 2m 47s | 89,534 | `9d5a56d` |
| **Total** | | 24m 18s | 556,632 | 8 |
Tokens are the subagents' own; this session's context is not in them.

**Result** · 2026-12-08 · local, OfCourse at `http://localhost:3000` against `node bin/tuin.js start` on this branch
- Run by hand and passed: steps 1–7 and 9. Step 1 asked OfCourse for a code at start because its earlier pairing was not in the registry (no backup to confirm); the upgrade path itself was checked separately: a pairing in the form 0.1.1 writes got `ready` with no code.
- Two rounds of fixes came from it: the CLI printed a stale 0.1.0 (now read from `package.json`), and a waiting page got a new code every 5 minutes (now made only when a page asks or Enter is pressed).
- Not run by hand: step 8 (README; the review checked criterion 28 item by item) and steps 10–11 after the review fixes (covered by `test/cli.test.js` and `test/server.test.js`).
