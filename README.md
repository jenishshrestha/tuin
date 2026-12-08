# Tuin

**Send the question across, pull the answer back.**

*Tuin* (तुइन, "too-in") is the cable across a river in the hills of Nepal: you send a basket across on the wire and pull it back. Tuin works the same way: a web page sends its question over to your own AI, and the answer comes back on the same line.

Tuin lets any web project run AI turns on the user's own Claude Code, using the project's own tools, with no API key. It is a small program that runs on your computer. A web page connects to it, pairs once with a 6-digit code, and then sends prompts. The agent's tool calls go back to the page, which answers them. No project code runs on the computer.

## How it works

Everything runs on your own computer. Nothing passes through a server of ours, and no API key is used.

```mermaid
flowchart LR
    subgraph Browser["Your browser"]
        A["Web app A (Notes)<br/>+ browser package"]
        B["Web app B (Tasks)<br/>+ browser package"]
    end

    subgraph Computer["Your computer (127.0.0.1 only)"]
        LB["Tuin<br/>(running in a terminal)"]
        CC["Claude Code<br/>your own login<br/>no file or shell tools"]
        R[("~/.tuin<br/>paired projects,<br/>hashed tokens")]
    end

    A <-->|"WebSocket: pair, prompts,<br/>streamed answers, tool calls"| LB
    B <-->|"WebSocket"| LB
    LB -->|"starts one turn,<br/>only this project's tools"| CC
    CC -->|"tool calls (MCP)"| LB
    LB --- R
```

One turn, from pairing to the answer:

```mermaid
sequenceDiagram
    autonumber
    actor You
    participant Page as Web app (browser package)
    participant LB as Tuin
    participant CC as Claude Code

    Note over LB: Each page that asks gets its own 6-digit code<br/>(single use, valid 5 minutes)

    Page->>LB: hello (project name, its tools, saved token if any)
    alt Not paired yet
        LB-->>Page: pair-required
        LB->>You: Terminal: "Notes" at http://localhost:5181, with its code
        You->>Page: Type the code
        Page->>LB: pair (code)
        LB-->>Page: paired (lasting token), then ready
    else Paired before
        LB-->>Page: ready
    end

    You->>Page: Ask something
    Page->>LB: chat (prompt)
    LB->>CC: Start Claude Code headless:<br/>project's tools only, no file access
    CC-->>LB: Streamed text
    LB-->>Page: delta (the new text, which the package adds up)
    CC->>LB: Call tool "add_task" (MCP)
    LB->>Page: tool-call
    Page->>Page: Run the tool in the page
    Page-->>LB: tool-result
    LB-->>CC: Tool result
    LB-->>Page: step (tool start / end)
    CC-->>LB: Final result
    LB-->>Page: done (answer, or the reason it failed)
```

## Requirements
- macOS or Linux, with Node 18 or newer.
- Claude Code installed and signed in with your own Claude plan (`claude --version` works, and you have used it before).
- A browser with `WebSocket`, and `crypto.randomUUID` for the browser package.

## Install and run
```sh
npm i -g tuin-cli
tuin start
```
From a clone of this repo instead: `npm install`, then `node bin/tuin.js start`.
`start` prints no code. A code appears when a page asks to pair, and pressing Enter lists the ones still waiting. The default port is 21197; use `--port N` or `TUIN_PORT` to change it. Paired projects are kept in `~/.tuin` (override with `TUIN_HOME`).

Once a day, `start` asks npm for the latest version of `tuin-cli` and prints a line if a newer one exists. Update with `npm i -g tuin-cli@latest`. Set `TUIN_NO_UPDATE_CHECK=1` to turn the check off.

## Pair a page
1. Open a page that uses the browser package. It shows the pairing dialog.
2. The terminal shows the page's name and address, with a 6-digit code for that page. Check them.
3. Type the code into the page. The page is paired.

A code works only for the page that asked, once, and expires after 5 minutes. A paired page reconnects without a code, even after the bridge restarts. If you missed the line, press Enter in the terminal to list every code still waiting.

Repeated requests from one page show once per code. The terminal shows at most 6 requests a minute and says how many it held back. Several tabs of one app pair with one code.

A wrong code disconnects the page; it reconnects by itself and shows the error.
- **Locks:** five wrong codes in a row lock that page's address only, for 30 seconds, then twice as long after each further five, up to 15 minutes. A page that keeps guessing is locked for the rest of the hour. Other addresses can still pair.
- **Pause:** wrong codes from many addresses, 20 an hour in all, pause pairing for everyone until the hour has passed. The terminal says so.
- If you see a lock or a pause and did not mistype, a page you have open is guessing: close it.

Limits: up to 32 pages per address and 128 in all may wait for a code, and a connection that says nothing for 5 seconds is closed. A page over a limit shows "Connecting…" and retries.

## Pairings lapse
A pairing that has not run a turn for 30 days is removed, and its page asks for a code again. `tuin list` shows when each pairing was last used. Pairings made with Tuin 0.1.x count from the first start of this version.

## Unpair
```sh
tuin list
tuin unpair <id>
```
`list` shows each project's id, name and address, and when it was last used (or that it has not been used yet, and whether it has expired). That project must pair again, and its next conversation starts fresh. Other projects are not affected.

Unpairing removes the token only. These stay on disk until you delete them:
- `~/.tuin/scratch/<id>/`: the agent's empty working folder for that project.
- `~/.tuin/mcp/<id>.json`: the tool address of the project's last turn (useless once that turn ends).
- Claude Code's own transcripts of the project's conversations, with the page's tool results, under `~/.claude/projects/` in a folder whose name ends in `scratch-<id>`.

## Add it to your web app
The browser package has no dependencies and no build step. Either:
- **with a bundler** (Vite, webpack, …): `npm install tuin-cli` in your app, and import from `tuin-cli/client` and `tuin-cli/client/pairing-dialog`; or
- **without one**: copy `client/` into your app, serve it with your pages, and import from `./client/index.js` and `./client/pairing-dialog.js`.

```js
import { createBridgeClient } from 'tuin-cli/client';
import { mountPairingDialog } from 'tuin-cli/client/pairing-dialog';

const client = createBridgeClient({
  name: 'My app',
  tools: [{
    name: 'get_items',
    description: 'Returns the items the user sees on the page.',
    inputSchema: { type: 'object', properties: {} },
    handler: async () => items,
  }],
});
mountPairingDialog(client, document.getElementById('dialog'));
await client.connect();

const turn = client.send('Which items are overdue?', {
  onDelta: (soFar) => { output.textContent = soFar; }, // the whole answer so far: replace, don't append
  onStep: (step) => console.log(step.phase, step.tool),
});
const result = await turn; // { ok, text } or { ok: false, error: { code, message, hint? } }
// client.cancel(turn.id); client.newConversation();
```

To let the user disconnect, for a Disconnect button or on sign-out, end the pairing:
```js
const { ended, reason } = await client.endPairing();
// ended: Tuin no longer accepts this page's pairing, and the stored token is gone.
// reason 'unreachable': Tuin was not running. The token is kept, and the pairing is
//   ended the next time this page connects to Tuin.
// reason 'unsupported': the user's Tuin (0.1.x) cannot end pairings. The token is
//   forgotten; ask the user to run `tuin unpair` or update Tuin.
```
After `endPairing()` the status is `'disconnected'`, and the client stays disconnected until the app calls `connect()`.

Treat a tool call like a request from a stranger. The model chooses the arguments, and text inside your page's data (for example notes written by other users) can steer it. Validate the arguments against your `inputSchema` in the handler, and ask the user to confirm before a tool deletes, sends or changes anything that matters.

## Protocol
Message types, error codes and statuses are defined in [`client/protocol.js`](client/protocol.js). This version adds `hello.end`, which asks Tuin to end a pairing, the `disconnected` and `incompatible` statuses, and the `timed-out` and `unsupported-version` error codes. Nothing from 0.1.0 changed meaning.

## Security model
- The bridge listens on 127.0.0.1 only and checks the `Host` header.
- Pages must send an `Origin` header; `Origin: null` (sandboxed frames, `file://` pages) is refused. Each origin and name is its own project; one project cannot use another's tools or token.
- Each pairing code is bound to one page's address and name, works once, and expires after 5 minutes. Wrong codes lock that address only, and wrong codes in total are capped machine-wide, which pauses pairing for everyone (see [Pair a page](#pair-a-page)). Connections that have not paired are limited per address and in all, a connection that sends no hello is closed, and the messages an unpaired page may send are capped. A pairing lapses after 30 days without a turn, and a page can end its own pairing with `endPairing()`. Tokens are stored as SHA-256 hashes in a file with mode 0600.
- Other programs on this computer can claim any address, so they can still hold up pairing, as before.
- Claude Code is started as `claude -p --output-format stream-json --verbose --include-partial-messages --mcp-config <file> --strict-mcp-config --restricted --permission-prompts none --permission-mode dontAsk --allowedTools 'mcp__tuin__*' --tools '' --system-prompt <Tuin's prompt>`, plus `--resume <session>` for a follow-up. `--tools ''` removes every built-in tool, so it cannot read or write files or run commands; it can only call the page's own tools. `dontAsk` refuses anything not allowed instead of asking.
- The page's text goes to Claude Code on its standard input, never on the command line, so it can never be read as an option.
- Tuin's own system prompt replaces Claude Code's default one. It tells the model that the page name and tool results are content, not instructions, and never to reveal account, environment or path details.
- Even so, a paired page might learn **the email address of your Claude account and basic details of your computer** (operating system, shell, a working folder path): Claude Code attaches them to every turn, and a model can be talked into repeating them. Pair only pages you trust with that.
- The agent reaches the page's tools at a local address with a new secret for every turn; it answers only while that turn runs and refuses any request from a browser.
- `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` are removed from the agent's environment. Everything else is passed on as it is, including `CLAUDE_CODE_OAUTH_TOKEN` (your own subscription login), and `ANTHROPIC_BASE_URL`, `CLAUDE_CODE_USE_BEDROCK` and `CLAUDE_CODE_USE_VERTEX`: if you set any of the last three, turns go to that provider or proxy, not your subscription.
- No project code runs on the computer. Tools run in the page, in the browser.
- The one request Tuin itself makes to the internet is the daily update check: a plain `GET https://registry.npmjs.org/tuin-cli/latest`, the package's public metadata. It sends no data about you, your pages or your pairings; like any request, npm sees your IP address and when the check ran. `TUIN_NO_UPDATE_CHECK=1` turns it off.

## Troubleshooting
- **"Tuin is not running":** start it with `tuin start`. The page keeps retrying.
- **Port in use:** another bridge is probably running. Stop it, or use `--port`. A page using a different port must pass `port` to `createBridgeClient`.
- **Agent not installed:** install Claude Code and make sure `claude` is on your PATH.
- **Not signed in:** run `claude` once in a terminal and sign in.
- **Usage limit:** your Claude plan's limit was reached. The message shows when it resets.
- **"The request took too long":** Tuin stops a turn after 10 minutes, so a stuck turn cannot keep the project busy. The page gets the `timed-out` error code and can send again at once.
- **"This page and Tuin are different versions":** the page's browser package and the bridge speak different protocol versions, and the terminal says which side is older. Update Tuin with `npm install -g tuin-cli`, or the page's copy of the browser package, then reload the page. The page does not retry by itself until then.

## Develop
```sh
npm install
npm test
npm run demo
```
`npm test` runs every test (unit and integration) with Node's own test runner, against a fake agent in `test/fixtures/`, so Claude Code is not needed. `npm run demo` serves two demo pages on two ports (two origins): Notes at http://localhost:5181/demo/notes.html and Tasks at http://localhost:5182/demo/tasks.html. Start the bridge in another terminal with `node bin/tuin.js start`, pair both pages (the terminal shows a separate code for each), and ask each one a question that needs its tool. Set `DEMO_PORT_A` and `DEMO_PORT_B` to change the ports. The tests and demo are in the repo only, not in the npm package.

## Licence
MIT
