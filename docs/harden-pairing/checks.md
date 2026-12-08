## Checks · 2026-12-08

**Checked 15 criteria and 10 other sections · 23 findings · 2 irreversible (#1 lapsed 0.1.x pairings, #2 new protocol names)**

To apply fixes, tell Claude which: "accept 2 and 5". Nothing changes until you do.

### Results

| Check | Result |
| --- | --- |
| ⚠️ Irreversible decisions | **2 findings** · #1 #2 |
| Contradictions | **3 findings** · #3 #4 #5 |
| Knock-on effects | **4 findings** · #6 #7 #8 #9 |
| Regressions to current behaviour | **2 findings** · #10 #11 |
| Unverified assumptions | **2 findings** · #12 #13 |
| Existing or planned work that overlaps | Nothing found. |
| Ownership boundaries | **1 finding** · #14 |
| Time and lifecycle cases | **2 findings** · #15 #16 |
| Permissions and roles that rules depend on | **1 finding** · #17 |
| Friction and defaults that become answers | **2 findings** · #18 #19 |
| Measurability of each goal | **2 findings** · #20 #21 |
| Coverage of the source document | **1 finding** · #22 (the security test's own report is not in the repo; the intent was checked against the code) |
| Day-one value of the release | **1 finding** · #23 |

### Findings

#### 1 · Irreversible decisions

| Criteria 10, 12 · Open question 1 | |
| --- | --- |
| **Problem** | Pairings made by 0.1.x store only when they were paired, not when they were last used. The intent does not say when such a pairing counts as last used, or whether an expired pairing is removed from the registry or kept and refused. If the first start of this release counts from the pairing date and removes what has lapsed, every older pairing is deleted at once and no later release can bring it back. |
| **Evidence** | `src/registry.js:40-45`, `bin/tuin.js:78`, "Given a pairing unused for longer than the expiry, when its page connects with its token, then Tuin answers pair-required" |
| **Change** | New criterion: "Given a pairing made before this release, then its expiry counts from the first start of this release, and `tuin list` shows it as not used since the upgrade." Open question for Jenish: "Is an expired pairing removed from the registry, or kept and refused until `tuin unpair`?" |
| **Status** | Accepted · new criteria 21, 22 · open question answered as decision 4 |

#### 2 · Irreversible decisions

| Constraints · Criteria 2, 4, 13, 15 | |
| --- | --- |
| **Problem** | Apps copy `client/` into their own code, so every message type, error code and status this release adds lives on in those copies, and Tuin must answer it for good. The intent asks for "additions" but names none, so they will be chosen during the build. The refusals in criteria 2 and 4 are where a new error code is most likely, and a 0.1.0 copy hands any code straight to the app. |
| **Evidence** | `README.md:106`, `client/index.js:180-186`, `client/protocol.js:48-58`, "New behaviour arrives as additions." |
| **Change** | Open question for Jenish: "Which message types, error codes and statuses does this release add to the protocol? Each is permanent once an app copies the client." Change criterion 2 to: "Given origin A is locked, when A sends the correct code before its lock ends, then A is refused with the bad-code error, as today, and its message says when it may try again." |
| **Status** | Accepted · changed criterion 2 · open question 5 |

#### 3 · Contradictions

| Criteria 4, 5 · Proposed outcome · Story 1 | |
| --- | --- |
| **Problem** | Under criterion 4, one background page that holds the unpaired limit stops every other page from pairing, which is Problem 1 by another route. Every connection is unpaired until its hello arrives, so a paired page that reloads, or reconnects after `tuin start`, is refused too; criterion 5 covers only a page that is already connected. Today a socket that never sends hello is never closed, so the page keeps its slots while its tab is open, and "the existing ones are unaffected" protects them. |
| **Evidence** | `src/server.js:353-357`, `src/server.js:215-231`, `client/index.js:206-224`, `README.md:89`, "then it is refused and the existing ones are unaffected" |
| **Change** | Change criterion 4 to: "Given one origin holds as many unpaired connections as one origin may, when it opens another, then that one is refused and other origins can still connect and pair." New criterion: "Given the unpaired limit is reached, when a page with a valid token connects, then it is ready." New criterion: "Given a connection that sends no hello within a few seconds, then Tuin closes it." |
| **Status** | Accepted · changed criterion 6 (was 4) · new criteria 8, 9 |

#### 4 · Contradictions

| Criteria 6, 9 | |
| --- | --- |
| **Problem** | Criterion 6 shows an origin's request once, but criterion 9 keeps codes expiring after five minutes. When a waiting origin's code expires, the user needs the new one, which is a second line. Read literally, "once" would also hide a request from an origin that was paired, later unpaired, and asks again weeks after. |
| **Evidence** | `src/pairing.js:3`, `src/pairing.js:29-31`, "then the terminal shows its request once, not once per hello" |
| **Change** | Change criterion 6 to: "Given one origin sends hello repeatedly without pairing, then the terminal shows its request once for each code it is given, not once per hello." |
| **Status** | Accepted · changed criterion 10 (was 6) |

#### 5 · Contradictions

| Problem 3 · Story 3 · Criteria 6, 7, 8 · Open questions 2, 3 | |
| --- | --- |
| **Problem** | Problem 3 and story 3 tie the code to "the page", but the criteria and open questions key codes, locks, terminal lines and limits to the origin, while a pairing belongs to an origin and an app name together. Keyed by origin, a code shown for "Notes" also pairs "Tasks" on the same origin, and a second app on a shared origin such as `localhost:5173` has its request hidden by criterion 6. Keyed by origin and name, one origin can send hello under a new name each time and get a new line and code each time, because the page chooses its own name. |
| **Evidence** | `src/registry.js:5-7`, `src/server.js:222-224`, `src/server.js:51`, "Given a code shown for origin A, when origin B sends it, then B is refused" |
| **Change** | Open question for Jenish: "Are the code, the lock, the once-only terminal line and the limits keyed to the origin, or to the origin and app name?" Change criterion 8 to: "Given a code shown for origin A and app name N, when any other origin or app name sends it, then it is refused and A's code stays valid." |
| **Status** | Accepted · changed criterion 15 (was 8) · open question answered as decision 2 |

#### 6 · Knock-on effects

| Criteria 7, 10, 13 · Edge case 3 | |
| --- | --- |
| **Problem** | A page can move to pair-required on a connection that stays open, with no new hello: after `tuin unpair`, after another tab's disconnect, or when a lapse is found mid-connection. That path prints nothing to the terminal, and Tuin refuses a second hello on the same connection. Today the user can still use the one shared code printed at start and every five minutes; with a code per asking page, no code exists for that page, and its dialog asks for a code the terminal never showed. |
| **Evidence** | `src/server.js:268-272`, `src/server.js:315-319`, `src/server.js:337-338`, `src/server.js:80-83`, `client/index.js:120-127` |
| **Change** | New criterion: "Given a page moved to pair-required on an open connection, then its user can get a code for it from the terminal without reloading the page." |
| **Status** | Accepted · new criterion 17 |

#### 7 · Knock-on effects

| Criteria 11, 12 · Edge case 4 | |
| --- | --- |
| **Problem** | Recording last use means the running Tuin writes the registry file during normal use, while `tuin unpair` in another terminal writes the same file. Each reads the whole file and writes it all back, so a use recorded at the same moment as an unpair can write the removed pairing back, and its token works again. Today Tuin writes the file only when a page pairs. |
| **Evidence** | `src/registry.js:13-14`, `src/registry.js:37-47`, `src/registry.js:68-74`, "`tuin unpair` in another terminal still takes effect at once, as today." |
| **Change** | New edge case: "`tuin unpair` while Tuin records a use: the pairing stays removed (criteria 11, 12)." |
| **Status** | Accepted · new edge case |

#### 8 · Knock-on effects

| Criterion 1 | |
| --- | --- |
| **Problem** | Criterion 1 holds only if story 3 ships with it. Today one code serves every page, and both a lock and any successful pairing replace it, so A's lock or A's pairing changes the code B's user is reading off the terminal. Per-origin locks without per-page codes would still refuse B's "correct code". |
| **Evidence** | `src/pairing.js:46-50`, `src/pairing.js:53-59`, `src/server.js:80` |
| **Change** | New criterion: "Given origin A is locked or pairs, then the code shown for origin B does not change." |
| **Status** | Accepted · new criterion 5 |

#### 9 · Knock-on effects

| Criterion 15 · Affected users and systems | |
| --- | --- |
| **Problem** | Only criterion 15 requires a README change, but the README says `start` prints one code, that five wrong codes from any pages lock all pairing, and that a paired page reconnects without a code. Each becomes false in this release, and its advice to close a guessing page depends on the global lock message. |
| **Evidence** | `README.md:43`, `README.md:82`, `README.md:87-91`, `README.md:139` |
| **Change** | New criterion: "Given the README, then it describes codes per page, locks per origin, the connection limits, expiry and the last-used column of `tuin list`." |
| **Status** | Accepted · new criterion 28 |

#### 10 · Regressions to current behaviour

| Criterion 1 · Open question 3 | |
| --- | --- |
| **Problem** | Today every wrong code from every page counts against one counter, so the whole machine allows five guesses per lock, with locks growing to 15 minutes, and guessing a code takes years. Counted per origin, a page can embed frames from any number of its own subdomains, each a fresh origin with five guesses before any lock. Guessing then runs as fast as connections open: at 20 guesses a second, a background tab is expected to hit a code within a day and pair itself to the user's Claude Code. |
| **Evidence** | `src/pairing.js:4-6`, `src/pairing.js:52-60`, `README.md:91`, "Does not block: today's numbers, applied per origin." |
| **Change** | New criterion: "Given wrong codes from any number of origins, then Tuin checks no more wrong codes per hour across all origins than 0.1.0 does." Open question for Jenish, blocking the build: "How does Tuin keep that cap without one origin's guessing refusing another origin's correct code (criterion 1)?" |
| **Status** | Accepted · new criterion 4 · open question answered as decision 1 |

#### 11 · Regressions to current behaviour

| Criterion 4 · Constraints | |
| --- | --- |
| **Problem** | The intent does not say what a refused 0.1.0 client shows. Refused before the socket opens, it gets no frame and tells the user "Tuin is not running. Start it in a terminal: tuin start". Accepted and then closed, it ignores any error frame outside pairing, shows "Connecting to Tuin…", and retries every 2 seconds because each frame resets its back-off. |
| **Evidence** | `client/index.js:113-115`, `client/index.js:180-187`, `client/index.js:239-247`, `client/pairing-dialog.js:8-13`, `client/pairing-dialog.js:20-22` |
| **Change** | New criterion: "Given a 0.1.0 client is refused because a limit is reached, then it does not tell the user that Tuin is not running." |
| **Status** | Accepted · new criterion 12 |

#### 12 · Unverified assumptions

| Proposed outcome · Story 2 · Criterion 6 · Open question 2 | |
| --- | --- |
| **Problem** | The intent treats one origin as one page, but one page can embed frames from as many origins as it controls, each opening its own sockets. A per-origin limit and a once-per-origin terminal line then stop nothing: a thousand subdomains give a thousand requests and codes on screen (criterion 7) and enough sockets to fill any total limit. "A page can affect only its own pairing" cannot hold against such a page while the total limit is finite. |
| **Evidence** | `src/server.js:232-233`, `src/server.js:446`, "Given one origin sends hello repeatedly without pairing", "A page can affect only its own pairing" |
| **Change** | New criterion: "Given hellos from any number of origins without pairing, then the terminal shows at most a set number of pairing requests a minute and says how many it held back." Change the proposed outcome to: "A page from one origin can affect only its own pairing; a page using many origins can slow pairing but never pair without the user's code." |
| **Status** | Accepted · new criterion 11 · changed proposed outcome |

#### 13 · Unverified assumptions

| Edge case 3 · Criterion 13 | |
| --- | --- |
| **Problem** | The edge case says the other tab "is refused on its next turn with a not-paired error". Today a refused turn gets an `unpaired` frame and no `done`, so the 0.1.0 client's `send()` promise never settles while the socket stays open. The same happens today after `tuin unpair`. |
| **Evidence** | `src/server.js:268-272`, `client/index.js:120-127`, `client/index.js:166-175`, `client/index.js:281-300` |
| **Change** | Change edge case 3 to: "Two tabs of the same app, one disconnects: the other's next turn ends at once with a not-paired error and its status becomes pair-required, in 0.1.0 clients too (criterion 13)." |
| **Status** | Accepted · changed edge case 3 |

#### 14 · Ownership boundaries

| Affected users and systems · Constraints · Dependencies | |
| --- | --- |
| **Problem** | The intent names the client `tuin-cli/client`, but the README tells apps to copy `client/` into their own code, and the package defines no such entry. Each app owns a frozen copy and each user upgrades Tuin separately, so both mixes happen: an old copy with a new Tuin, and a new copy with an old Tuin. The constraint covers only the first; against a 0.1.x Tuin, a new copy's disconnect gets "Unknown message type.", which the client ignores outside pairing, while Tuin keeps the token valid. |
| **Evidence** | `README.md:106`, `package.json:27-33`, `src/server.js:337-338`, `client/index.js:180-187`, "Apps that embed the browser client (`tuin-cli/client`)" |
| **Change** | Change the first constraint to: "Every copy of the 0.1.0 client keeps working against this Tuin with no change to its calls, statuses or error codes, and a copy of the new client used with a 0.1.x Tuin reports that the pairing was not ended there." |
| **Status** | Accepted · changed first constraint · client named as copied `client/` |

#### 15 · Time and lifecycle cases

| Criterion 15 · Dependencies | |
| --- | --- |
| **Problem** | The call can reach Tuin only over an open connection, but OfCourse will make it at sign-out and from a button while Tuin may be stopped, restarting, or the socket closed. If the call still forgets the stored token, the result is Problem 5 again: the browser copy is gone and Tuin still accepts the token, with only `tuin unpair` or expiry left to end it. The intent does not say what the call reports or keeps in that case. |
| **Evidence** | `client/index.js:63-69`, `client/index.js:239-247`, "it offers one call that ends the pairing and forgets the stored token" |
| **Change** | New criterion: "Given Tuin cannot be reached, when the app ends the pairing, then the call says the pairing was not ended in Tuin instead of reporting success." Open question for Jenish: "In that case, does the client keep the stored token so a later call can end the pairing?" |
| **Status** | Accepted · new criterion 26 · open question answered as decision 5 |

#### 16 · Time and lifecycle cases

| Criterion 13 · Edge case 3 | |
| --- | --- |
| **Problem** | A turn already running when a page ends its pairing, in that tab or another tab of the app, keeps running and keeps calling the page's tools, because Tuin checks the token only when a turn starts. At sign-out that lets the agent act on the page after the user has signed out. The edge cases cover a running turn only for expiry. |
| **Evidence** | `src/server.js:268`, `src/server.js:385-389`, "A pairing that expires while a turn is running: the turn finishes" |
| **Change** | New edge case: "A page ends its pairing while a turn runs in it or in another tab of the app: the turn is cancelled and ends with a not-paired error (criterion 13)." |
| **Status** | Accepted · new edge case |

#### 17 · Permissions and roles that rules depend on

| Criteria 1, 8, 14 · Open questions 2, 3 | |
| --- | --- |
| **Problem** | Every new rule trusts the Origin header to say who is asking. Browsers guarantee it, but any other program on the computer can send any Origin and Host. Such a program can lock or fill OfCourse's own origin, so criterion 1's promise to B fails when "A" claims B's origin, and the intent does not say whether such programs are in its threat model. |
| **Evidence** | `src/server.js:110-113`, `src/server.js:446`, "Any website the user has open can do this in the background." |
| **Change** | Add to Out of scope: "Programs running on this computer, which can send any Origin: they can still lock or fill pairing for any origin, as they can today." |
| **Status** | Accepted · added to Out of scope |

#### 18 · Friction and defaults that become answers

| Open question 2 · Criteria 4, 5 | |
| --- | --- |
| **Problem** | "Pick conservative numbers" reads as low limits, and that default is what will be built. Low limits make criterion 4 easy for one page to fill, and they also refuse normal use, because every tab is unpaired until its hello and every open tab reconnects after `tuin start`. |
| **Evidence** | "Does not block: pick conservative numbers and make them constants.", `client/index.js:88-95`, `client/index.js:206-224`, `README.md:89` |
| **Change** | Change open question 2's default to: "Does not block: high enough that 20 open tabs of one app all reconnect at once after `tuin start` without a refusal." |
| **Status** | Accepted · changed open question 2's default |

#### 19 · Friction and defaults that become answers

| Criterion 15 · Dependencies | |
| --- | --- |
| **Problem** | If the connection closes after a page ends its pairing, the client reconnects on its own by default, gets pair-required and shows the code dialog, and the terminal prints a pairing request for the app the user just disconnected. At OfCourse sign-out that puts a pairing prompt in front of a user who is leaving. |
| **Evidence** | `client/index.js:30`, `client/index.js:88-95`, `client/index.js:239-247`, `src/server.js:232-233`, `client/pairing-dialog.js:14-19` |
| **Change** | New criterion: "Given a page has ended its own pairing, then the client does not ask Tuin to pair again until the app calls connect, and the terminal shows no pairing request for it until then." |
| **Status** | Accepted · new criterion 27 |

#### 20 · Measurability of each goal

| Criteria 10, 11 · Edge case 2 | |
| --- | --- |
| **Problem** | "Used" is not defined: a connection with a valid token, or a turn. If a connection counts, a forgotten tab that reconnects at every `tuin start` keeps its pairing alive for good. If only turns count, edge case 2 cannot happen, since a running turn is use; and criterion 10 checks only "when its page connects", so a tab that stays connected is never checked again. |
| **Evidence** | "Given a pairing unused for longer than the expiry, when its page connects with its token", "A pairing that expires while a turn is running", `src/server.js:227`, `src/server.js:268` |
| **Change** | Change criterion 10 to: "Given a pairing with no turn started for longer than the expiry, when its page connects or starts a turn, then Tuin answers pair-required and the terminal shows a code." Open question for Jenish: "Is a turn, or a connection, what counts as use?" |
| **Status** | Accepted · changed criterion 18 (was 10) · open question answered as decision 3 |

#### 21 · Measurability of each goal

| Proposed outcome · Story 2 | |
| --- | --- |
| **Problem** | "Tuin stays responsive whatever a page sends" has no criterion beyond connection counts and terminal lines. Each connection may send frames of up to 1 MiB as fast as it likes, and Tuin parses every one and answers every bad one. Nothing says what responsive means or how it is checked. |
| **Evidence** | `src/server.js:16`, `src/server.js:304-318`, `src/server.js:337-338`, `src/server.js:352`, "Tuin stays responsive whatever a page sends." |
| **Change** | New criterion: "Given other pages send frames as fast as they can on every connection they are allowed, then a paired page's new turn starts within 2 seconds." |
| **Status** | Accepted · new criterion 13 |

#### 22 · Coverage of the source document

| Problem 1 · Open question 3 | |
| --- | --- |
| **Problem** | Problem 1 says six wrong codes lock pairing, but the code and the README say five, so the default "today's numbers" in open question 3 can be read two ways. |
| **Evidence** | `src/pairing.js:4`, `src/pairing.js:53`, `README.md:91`, "Six wrong codes from any origin lock pairing globally." |
| **Change** | Change Problem 1's first sentence to: "Five wrong codes from any origin lock pairing globally." |
| **Status** | Accepted · changed Problem 1 |

#### 23 · Day-one value of the release

| Story 5 · Dependencies | |
| --- | --- |
| **Problem** | Story 5 helps no one on release day. OfCourse runs its own copy of the client, so its Disconnect button and sign-out keep deleting only the browser's token until it copies the new client and makes the call. "Nothing in Tuin waits on OfCourse" leaves that step without an owner. |
| **Evidence** | `README.md:106`, "OfCourse will call the new disconnect from its Disconnect button and at sign-out once it exists. Nothing in Tuin waits on OfCourse." |
| **Change** | Change the dependency to: "OfCourse copies the new client and calls disconnect from its Disconnect button and at sign-out. Owner: Jenish. Story 5 is done when OfCourse ships it." |
| **Status** | Rejected |

Criteria checked: 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15

### Re-check · 2026-12-08

**Re-checked 28 changed parts · 13 findings**

| Check | Result |
| --- | --- |
| Irreversible decisions | Nothing found. |
| Contradictions | **2 findings** · #24 #25 |
| Knock-on effects | **2 findings** · #26 #27 |
| Regressions to current behaviour | **2 findings** · #28 #29 |
| Unverified assumptions | Nothing found. |
| Existing or planned work that overlaps | Nothing found. |
| Ownership boundaries | **1 finding** · #30 |
| Time and lifecycle cases | **1 finding** · #31 |
| Permissions and roles that rules depend on | Nothing found. |
| Friction and defaults that become answers | **2 findings** · #32 #33 |
| Measurability of each goal | **2 findings** · #34 #35 |
| Coverage of the source document | **1 finding** · #36 |
| Day-one value of the release | Nothing found. |

#### 24 · Contradictions

| Criteria 1, 4 · Decision 1 · Open question 3 | |
| --- | --- |
| **Problem** | Open question 3's default gives each origin five wrong codes with today's lock times, under a machine-wide cap no looser than 0.1.0. Today's lock times are the 0.1.0 schedule, so one origin on its own can send as many wrong codes an hour as 0.1.0 allows the whole machine (about 40 in the first hour, then 20 an hour), reach the cap, and pause pairing for every origin. Criterion 4 expects only "many origins" to reach the cap, but a count across all origins cannot tell one origin from many. With these defaults criterion 1 fails, and decision 1's "wrong codes lock only the origin that sent them" does not hold. |
| **Evidence** | `src/pairing.js:4-6`, `src/pairing.js:52-60`, "five per origin with today's lock times, and a machine-wide cap no looser than 0.1.0", "When wrong codes come from many origins and that machine-wide cap is reached, pairing pauses for every origin" |
| **Open question** | Must one origin on its own always be stopped before its wrong codes reach the machine-wide cap, even if that means a tighter limit per origin than open question 3's default? Owner: Jenish. Does not block: yes; a person who mistypes still gets five tries and today's lock times, and only an origin that keeps guessing is held below the cap. |

#### 25 · Contradictions

| Criteria 10, 14 · Decision 2 | |
| --- | --- |
| **Problem** | Decision 2 makes a code belong to an origin and an app name, but counts the once-per-code terminal line by origin, and criterion 10 shows a request "once for each code it is given". If each app name gets its own code, a page that sends a new name with every hello gets a new code and a new line every time, which counting by origin was meant to stop. If an origin has one request on screen at a time, a second app served from the same site (Notes at `/notes`, Tasks at `/tasks`) asking at the same moment never sees its code, against criterion 14. |
| **Evidence** | `src/server.js:222-224`, `src/registry.js:5-7`, "Locks, limits and the once-per-code terminal line count by origin, because a page chooses its own app name", "then the terminal shows each request with its own code, the app's name and its origin" |
| **Open question** | When an origin that is already asking sends a different app name, does the terminal show a new request with a new code? Owner: Jenish. Does not block: no; one origin has one request on screen at a time, and another app on that origin is shown once that code is used or expires. |

#### 26 · Knock-on effects

| Criteria 17, 18 · Edge case 2 | |
| --- | --- |
| **Problem** | Expiry makes it routine for several open tabs of one app to need pairing again, and criterion 17 has each get its own code. A project holds one token, so pairing a second tab replaces the first tab's token and the first tab is refused at its next turn. A refused 0.1.0 tab deletes the stored token, which every tab of the app shares, so it also deletes the token another tab has just saved. Each pairing can undo the last. Today this takes `tuin unpair`, or pairing two waiting tabs one after the other. |
| **Evidence** | `src/registry.js:37-47`, `src/server.js:268-272`, `client/index.js:29-32`, `client/index.js:120-127`, "its user can get a code for it from the terminal without reloading the page" |
| **Open question** | When several open tabs of one app must pair again, is pairing one of them enough for the others? Owner: Jenish. Does not block: yes; the others need at most a reload, never a second code. |

#### 27 · Knock-on effects

| Criteria 21, 22 · Edge case 6 | |
| --- | --- |
| **Problem** | Edge case 6 protects `tuin unpair` only while Tuin "records a use". Criteria 21 and 22 give the running Tuin more reasons to write the registry: removing an expired pairing, and, if it is kept there, the first start of this release. Each write reads the whole file and writes it all back, so any of them at the moment `tuin unpair` runs can bring back the pairing just removed, and its token works again. |
| **Evidence** | `src/registry.js:13-14`, `src/registry.js:29-35`, `src/registry.js:68-74`, "`tuin unpair` while Tuin records a use: the pairing stays removed" |
| **Open question** | Must `tuin unpair` stick whatever Tuin is writing to the registry at that moment, including removing an expired pairing? Owner: Jenish. Does not block: yes. |

#### 28 · Regressions to current behaviour

| Criteria 10, 11 · Story 3 | |
| --- | --- |
| **Problem** | Today one code serves every page and is printed with every request and at every rotation, so during a flood of requests the user can still read a working code and pair. With a code per page, shown once per code (criterion 10), and requests over a set number a minute held back (criterion 11), the request of the page the user is pairing can be held back for each code it is given, and the user never sees its code while the flood lasts. |
| **Evidence** | `src/pairing.js:8-10`, `src/server.js:80`, `src/server.js:83`, `src/server.js:232-233`, "the terminal shows at most a set number of pairing requests a minute and says how many it held back" |
| **Open question** | While the terminal is holding back pairing requests, can the user still get the code for the page they are pairing? Owner: Jenish. Does not block: yes, in the same way as criterion 17. |

#### 29 · Regressions to current behaviour

| First constraint · Criteria 25, 26 · Decision 5 | |
| --- | --- |
| **Problem** | A 0.1.x Tuin answers a request to end a pairing with "Unknown message type.", so the call can never succeed there. If the client keeps the stored token in that case, as decision 5 does when Tuin cannot be reached, every later call fails too and the token is never forgotten. An app that moves its Disconnect button to the new call then stops forgetting the token for users still on 0.1.x, which the button does today. |
| **Evidence** | `src/server.js:337-338`, "a copy of the new client used with a 0.1.x Tuin reports that the pairing was not ended there", "keeps the stored token and says the pairing was not ended", "An app's Disconnect button can only delete the browser's copy of the token." |
| **Open question** | When the disconnect call reaches a Tuin too old to end pairings, does the client still forget the stored token? Owner: Jenish. Does not block: yes, and the call still says the pairing was not ended in Tuin. |

#### 30 · Ownership boundaries

| Criteria 26, 27 · Decision 5 · Dependencies | |
| --- | --- |
| **Problem** | Decision 5 keeps the token "so a later call can end it", but nothing says who makes that call. OfCourse calls at sign-out, as its page goes away. Meanwhile the client reconnects on its own by default and sends the stored token in its hello, so when Tuin next runs, the page the user disconnected is ready again without a code, its tools callable, and the next person to use the app in that browser uses the same pairing. Criterion 27 covers only a page that did end its pairing. |
| **Evidence** | `client/index.js:30`, `client/index.js:88-95`, `client/index.js:216-224`, `client/index.js:239-247`, "the client keeps the stored token so a later call can end it", "OfCourse will call the new disconnect from its Disconnect button and at sign-out" |
| **Open question** | After a disconnect that did not reach Tuin, may any tab of the app be ready again without a code when Tuin next runs? Owner: Jenish. Does not block: no; the pairing is ended the next time the app reaches Tuin, and the page must pair with a code. |

#### 31 · Time and lifecycle cases

| Criteria 22, 24, 26 · Decision 5 | |
| --- | --- |
| **Problem** | Criteria 24 and 26 do not say what the call reports when it reaches Tuin but the pairing is already gone: removed by `tuin unpair`, lapsed and removed (criterion 22), or ended by an earlier call whose reply was lost with the connection. With expiry this becomes common for an app used rarely. If the call reports that the pairing was not ended, and keeps the token as decision 5 does, the app shows a failure for a pairing that no longer exists, and every later call fails the same way. |
| **Evidence** | `client/index.js:71-86`, "Given a page that is not paired, or a token for another origin or app name, when it asks to end a pairing, then nothing is removed", "the call says the pairing was not ended in Tuin instead of reporting success" |
| **Open question** | When the app ends a pairing that Tuin has already ended, does the call report success and forget the stored token? Owner: Jenish. Does not block: yes. |

#### 32 · Friction and defaults that become answers

| Criteria 17, 27 | |
| --- | --- |
| **Problem** | Criterion 27 stops the client asking to pair after a disconnect, but not what it shows, and none of today's four statuses fits. Left as it was, the ready-made dialog says "Connected to your local Claude Code."; pair-required shows a code box, the prompt finding 19 set out to remove, and criterion 17 would then offer a code that criterion 27 withholds; not-running and connecting say "Tuin is not running. Start it in a terminal: tuin start" and "Connecting to Tuin…", both false. Whichever is nearest to hand becomes the answer. |
| **Evidence** | `client/protocol.js:60-65`, `client/pairing-dialog.js:4-24`, `client/index.js:308-325`, "the client does not ask Tuin to pair again until the app calls connect" |
| **Open question** | After a page ends its own pairing, what does the pairing dialog say? Owner: Jenish. Does not block: that the page is disconnected from Tuin, with no code box. |

#### 33 · Friction and defaults that become answers

| Criteria 2, 4 | |
| --- | --- |
| **Problem** | Criterion 4 tells the terminal about the machine-wide pause but not the page, and criterion 2 covers only an origin that is itself locked. Nothing says whether a page whose origin is not locked, refused during the pause with its correct code, is told pairing is paused or gets today's "That code is wrong or expired" message, which the dialog shows as it is. Its user types the code again; if those tries count as wrong codes, the user's own origin locks too. In 0.1.0 a try during a lock is not counted. |
| **Evidence** | `src/server.js:243-251`, `src/pairing.js:40`, `client/pairing-dialog.js:57-64`, "pairing pauses for every origin, the terminal says so, and the pause ends on its own" |
| **Open question** | When the machine-wide pause refuses a page whose origin is not locked, is it told that pairing is paused and when to try again, with the try not counted against its origin? Owner: Jenish. Does not block: yes, with the bad-code error, as in criterion 2. |

#### 34 · Measurability of each goal

| Criterion 13 | |
| --- | --- |
| **Problem** | "a paired page's new turn starts within 2 seconds" names no point a test can observe. Tuin sends the page nothing when it starts a turn; the page's first sign is the agent's first text, step or answer, which depends on Claude Code and the model, not on Tuin. Measured at the page, the criterion tests the agent's speed rather than the other pages' effect. |
| **Evidence** | `src/server.js:146-211`, `src/server.js:193`, "then a paired page's new turn starts within 2 seconds" |
| **Open question** | Is criterion 13's 2 seconds counted to the moment Tuin starts the agent, or to the first text the page receives? Owner: Jenish. Does not block: to the moment Tuin starts the agent. |

#### 35 · Measurability of each goal

| Proposed outcome · Story 1 · Criteria 4, 6, 9 | |
| --- | --- |
| **Problem** | The proposed outcome lets a page using many origins "slow pairing", but nothing bounds how much. Criterion 4's pause ends on its own, and the same page can reach the cap again as soon as it does. Unpaired connections that have sent hello are never closed (criterion 9 closes only those that send none), so such a page can also hold the total unpaired limit, and criterion 6 protects other origins only from one origin at its own limit. Either way no other app can pair while its tab is open: Problem 1 again, for any site with subdomains. |
| **Evidence** | `src/server.js:215-235`, `src/server.js:353-368`, "a page using many origins can slow pairing but never pair without the user's code", "the pause ends on its own", "so that a background tab cannot lock me out" |
| **Open question** | How long may a page using many origins keep every other app from pairing? Owner: Jenish. Does not block: for as long as its tab is open, as one page can in 0.1.0, provided the terminal says that pairing is held up. |

#### 36 · Coverage of the source document

| Problem 2 · Criteria 6, 8, 9 | |
| --- | --- |
| **Problem** | The security test opened 400 sockets at once, and no criterion says what that test should now show. A page's token arrives only in its hello, after the socket is accepted, and criterion 8 makes a page with a valid token ready even when the limit is reached; so a socket refused for a limit before its hello may be a paired page that criterion 8 says must be ready. The same 400 sockets may all be accepted again, each closed within "a few seconds" (criterion 9), and read against Problem 2's own test the release could look unfixed. |
| **Evidence** | `src/server.js:353-357`, `src/server.js:440-447`, `client/index.js:206-224`, "400 sockets opened at once were all accepted", "Given the unpaired limit is reached, when a page with a valid token connects, then it is ready." |
| **Open question** | When the security test's 400 sockets are opened at once again, must Tuin refuse some of them, or is closing them within a few seconds enough? Owner: Jenish. Does not block: closing them within a few seconds is enough, provided criteria 7, 8 and 13 hold. |
