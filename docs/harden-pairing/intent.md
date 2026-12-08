# Harden pairing: lockout, limits, expiry and a real disconnect
_Intent written 8 Dec 2026 with Jenish. Source: a security test of tuin-cli 0.1.0
from a paired app (OfCourse) and a read of `src/registry.js`, `src/pairing.js`
and `src/server.js`. Revised 8 Dec 2026 after the checks in
[checks.md](checks.md): findings 1 to 22 accepted, 23 rejected._

## Problem
Tuin's access controls held under test: origin and host checks, a token bound to
origin and app name, a hashed token on disk, no file or shell access for a page.
Five weaknesses remain. None lets a page reach the user's files; each lets a
page disrupt pairing or keeps a pairing alive longer than the user expects.

1. **One page can lock pairing for every app.** Five wrong codes from any origin
   lock pairing globally. While locked, a different origin with the correct code
   is refused. Any website the user has open can do this in the background.
2. **No limit on connections.** 400 sockets opened at once were all accepted.
   Each unpaired hello also writes a line to the terminal, so a page can flood it.
3. **The pairing code is not tied to the page that asked.** One code is valid for
   whichever origin sends it, so the terminal cannot say which page a code is for.
4. **A pairing never expires.** A token issued months ago is accepted until
   someone runs `tuin unpair`.
5. **A page cannot end its own pairing.** An app's Disconnect button can only
   delete the browser's copy of the token. Tuin still accepts that token.

## Proposed outcome
A page from one origin can affect only its own pairing; a page using many
origins can slow pairing but never pair without the user's code. A pairing ends
when the user or the app ends it or when it has gone unused, and Tuin stays
responsive whatever a page sends.

## Affected users and systems
- People running `tuin start` on their own computer.
- Apps that embed the browser client (`client/`, which each app copies into its
  own code): OfCourse today.
- The CLI (`tuin start`, `tuin list`, `tuin unpair`), the server, the registry
  file, the browser client and its error codes, the README.

## Scope
The pairing flow, the registry, the WebSocket server's handling of unpaired
connections, and the browser client's public interface. macOS and Linux.

## User stories
1. As a Tuin user, I want one misbehaving page not to stop me pairing another
   app, so that a background tab cannot lock me out.
2. As a Tuin user, I want Tuin to stay usable whatever a page sends, so that a
   page cannot exhaust it or bury my terminal.
3. As a Tuin user, I want the terminal to tell me which page a code is for, so
   that I never pair a page I did not mean to.
4. As a Tuin user, I want an unused pairing to lapse, so that an old browser
   does not stay trusted forever.
5. As an app developer, I want my Disconnect button to end the pairing in Tuin,
   so that "disconnected" is true on both sides.

## Acceptance criteria
**Story 1: lockout**
1. Given origin A has sent wrong codes until it is locked, when origin B sends
   the correct code, then B is paired.
2. Given origin A is locked, when A sends the correct code before its lock ends,
   then A is refused with the bad-code error, as today, and its message says
   when it may try again.
3. Given origin A is locked, when an already paired page connects with its token,
   then it is ready, as today.
4. Given wrong codes from any number of origins, then Tuin checks no more wrong
   codes per hour across all origins than 0.1.0 does. When wrong codes come from
   many origins and that machine-wide cap is reached, pairing pauses for every
   origin, the terminal says so, and the pause ends on its own.
5. Given origin A is locked or pairs, then the code shown for origin B does not
   change.

**Story 2: limits**
6. Given one origin holds as many unpaired connections as one origin may, when
   it opens another, then that one is refused and other origins can still
   connect and pair.
7. Given a paired page is connected, when the unpaired limit is reached by other
   origins, then the paired page's turns still run.
8. Given the unpaired limit is reached, when a page with a valid token connects,
   then it is ready.
9. Given a connection that sends no hello within a few seconds, then Tuin
   closes it.
10. Given one origin sends hello repeatedly without pairing, then the terminal
    shows its request once for each code it is given, not once per hello.
11. Given hellos from any number of origins without pairing, then the terminal
    shows at most a set number of pairing requests a minute and says how many
    it held back.
12. Given a 0.1.0 client is refused because a limit is reached, then it does not
    tell the user that Tuin is not running.
13. Given other pages send frames as fast as they can on every connection they
    are allowed, then a paired page's new turn starts within 2 seconds.

**Story 3: the code and the page**
14. Given two pages are asking to pair, then the terminal shows each request
    with its own code, the app's name and its origin.
15. Given a code shown for origin A and app name N, when any other origin or app
    name sends it, then it is refused and A's code stays valid.
16. Given a code, then it is still single use and still expires, as today.
17. Given a page moved to pair-required on an open connection, then its user can
    get a code for it from the terminal without reloading the page.

**Story 4: expiry**
18. Given a pairing with no turn started for longer than the expiry, when its
    page connects or starts a turn, then Tuin refuses its token, the page is
    asked to pair again, and the terminal shows a code for it.
19. Given a pairing with a turn started within the expiry, when its page
    connects, then it is ready with no code.
20. Given `tuin list`, then each pairing shows when it was last used.
21. Given a pairing made before this release, then its expiry counts from the
    first start of this release, and `tuin list` shows it as not used since the
    upgrade.
22. Given a pairing that has expired, then Tuin refuses its token and removes it
    from the registry.

**Story 5: disconnect**
23. Given a paired page, when it asks Tuin to end its pairing, then its token is
    refused from then on, on this and every later connection.
24. Given a page that is not paired, or a token for another origin or app name,
    when it asks to end a pairing, then nothing is removed.
25. Given the browser client, then it offers one call that ends the pairing and
    forgets the stored token, and the README documents it.
26. Given Tuin cannot be reached, when the app ends the pairing, then the call
    says the pairing was not ended in Tuin instead of reporting success, and the
    client keeps the stored token so a later call can end it.
27. Given a page has ended its own pairing, then the client does not ask Tuin to
    pair again until the app calls connect, and the terminal shows no pairing
    request for it until then.

**All stories: documentation**
28. Given the README, then it describes codes per page, locks per origin and the
    machine-wide cap, the connection limits, expiry, the last-used column of
    `tuin list`, and the disconnect call.

## Edge cases
- A lock must not outlive a restart in a way that locks the user out for good
  (criteria 1, 2, 4). From the test: the lock expires on its own today.
- A tab that stays connected past the expiry without starting a turn: its next
  turn is refused and it is asked to pair again (criterion 18).
- Two tabs of the same app, one disconnects: the other's next turn ends at once
  with a not-paired error and its status becomes pair-required, in 0.1.0 clients
  too (criterion 23).
- A page ends its pairing while a turn runs in it or in another tab of the app:
  the turn is cancelled and ends with a not-paired error (criterion 23).
- `tuin unpair` in another terminal still takes effect at once, as today.
- `tuin unpair` while Tuin records a use: the pairing stays removed
  (criteria 19, 20).

## Constraints
- Every copy of the 0.1.0 client keeps working against this Tuin with no change
  to its calls, statuses or error codes, and a copy of the new client used with
  a 0.1.x Tuin reports that the pairing was not ended there.
- The token stays hashed on disk; the registry file stays readable by its owner
  only.
- Tuin keeps listening on this computer only.

## Out of scope
- Windows support, and agents other than Claude Code.
- What a paired page may ask the agent to do: the test found no way to read
  files, run commands or reach account details.
- Protecting an app against scripts injected into its own pages: that is the
  app's job.
- Programs running on this computer, which can send any Origin: they can still
  lock or fill pairing for any origin, as they can today.

## Dependencies
- OfCourse will call the new disconnect from its Disconnect button and at
  sign-out once it exists. Nothing in Tuin waits on OfCourse.

## Decisions
Made by Jenish on 8 Dec 2026, from the checks.
1. **Guessing:** wrong codes lock only the origin that sent them. A
   machine-wide cap, no looser than 0.1.0, still applies when wrong codes come
   from many origins (finding 10).
2. **What a code and a lock belong to:** a code is valid only for the origin and
   app name shown beside it. Locks, limits and the once-per-code terminal line
   count by origin, because a page chooses its own app name (finding 5).
3. **What counts as use:** starting a turn. A connection alone does not keep a
   pairing alive (finding 20).
4. **Expired pairings** are refused and removed from the registry. Pairings
   from 0.1.x count as used at the first start of this release (finding 1).
5. **A disconnect that cannot reach Tuin** keeps the stored token and says the
   pairing was not ended (finding 15).

## Open questions
1. How long before an unused pairing expires? Owner: Jenish. Does not block:
   30 days is a reasonable default.
2. What are the limits: unpaired connections in total, and per origin? Owner:
   Jenish. Does not block: high enough that 20 open tabs of one app all
   reconnect at once after `tuin start` without a refusal.
3. How many wrong codes lock one origin, and for how long; and at what point
   does the machine-wide cap apply? Owner: Jenish. Does not block: five per
   origin with today's lock times, and a machine-wide cap no looser than 0.1.0.
4. Should the terminal print a line each time a paired page connects, so the
   user sees who is using their AI? Owner: Jenish. Does not block.
5. Which message types, error codes and statuses does this release add to the
   protocol? Each is permanent once an app copies the client. Owner: Jenish.
   Does not block: the plan lists each one, and reuses an existing one wherever
   a 0.1.0 client already handles it.
6. Must one origin on its own always be stopped before its wrong codes reach
   the machine-wide cap, even if that means a tighter limit per origin than
   open question 3's default? Owner: Jenish. Does not block: yes; a person who
   mistypes still gets five tries and today's lock times, and only an origin
   that keeps guessing is held below the cap.
7. When an origin that is already asking sends a different app name, does the
   terminal show a new request with a new code? Owner: Jenish. Does not block:
   no; one origin has one request on screen at a time, and another app on that
   origin is shown once that code is used or expires.
8. When several open tabs of one app must pair again, is pairing one of them
   enough for the others? Owner: Jenish. Does not block: yes; the others need
   at most a reload, never a second code.
9. Must `tuin unpair` stick whatever Tuin is writing to the registry at that
   moment, including removing an expired pairing? Owner: Jenish. Does not
   block: yes.
10. While the terminal is holding back pairing requests, can the user still get
    the code for the page they are pairing? Owner: Jenish. Does not block: yes,
    in the same way as criterion 17.
11. When the disconnect call reaches a Tuin too old to end pairings, does the
    client still forget the stored token? Owner: Jenish. Does not block: yes,
    and the call still says the pairing was not ended in Tuin.
12. After a disconnect that did not reach Tuin, may any tab of the app be ready
    again without a code when Tuin next runs? Owner: Jenish. Does not block:
    no; the pairing is ended the next time the app reaches Tuin, and the page
    must pair with a code.
13. When the app ends a pairing that Tuin has already ended, does the call
    report success and forget the stored token? Owner: Jenish. Does not block:
    yes.
14. After a page ends its own pairing, what does the pairing dialog say? Owner:
    Jenish. Does not block: that the page is disconnected from Tuin, with no
    code box.
15. When the machine-wide pause refuses a page whose origin is not locked, is it
    told that pairing is paused and when to try again, with the try not counted
    against its origin? Owner: Jenish. Does not block: yes, with the bad-code
    error, as in criterion 2.
16. Is criterion 13's 2 seconds counted to the moment Tuin starts the agent, or
    to the first text the page receives? Owner: Jenish. Does not block: to the
    moment Tuin starts the agent.
17. How long may a page using many origins keep every other app from pairing?
    Owner: Jenish. Does not block: for as long as its tab is open, as one page
    can in 0.1.0, provided the terminal says that pairing is held up.
18. When the security test's 400 sockets are opened at once again, must Tuin
    refuse some of them, or is closing them within a few seconds enough? Owner:
    Jenish. Does not block: closing them within a few seconds is enough,
    provided criteria 7, 8 and 13 hold.

## Delivery
**8 Dec 2026.** Pull request: [feat/harden-pairing](https://github.com/jenishshrestha/tuin-cli/compare/feat/harden-pairing?expand=1).
- Criteria 1–27 are covered by tests in `test/registry.test.js`, `test/pairing.test.js`, `test/client.test.js`, `test/server.test.js` and `test/cli.test.js` (89 tests, all passing); criterion 28 (README) was checked by hand in the review.
- Smoke-tested by hand with OfCourse: upgrade, reconnect, last use, unpair on an open page, per-page codes, the per-origin lock, pairing, and codes made only on demand. Details in `smoke.md`.
- QA should re-check: two tabs of one app after one re-pairs (the other's turn ends with not-paired), Enter listing every code newest first, and an app calling `endPairing()` once OfCourse ships the new client.
