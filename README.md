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

    Note over LB: Terminal shows a 6-digit code<br/>(single use, valid 5 minutes)

    Page->>LB: hello (project name, its tools, saved token if any)
    alt Not paired yet
        LB-->>Page: pair-required
        LB->>You: Terminal: "Pairing request from http://localhost:5181: Notes"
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
`start` prints a 6-digit pairing code. The default port is 21197; use `--port N` or `TUIN_PORT` to change it. Paired projects are kept in `~/.tuin` (override with `TUIN_HOME`).

## Pair a page
1. Open a page that uses the browser package. It shows the pairing dialog.
2. The terminal logs the project's name and address when the page connects. Check them.
3. Type the code from the terminal into the page. The page is paired and the terminal prints a new code.

Codes work once and expire after 5 minutes. A paired page reconnects without a code, even after the bridge restarts.

A wrong code disconnects the page; it reconnects by itself and shows the error. Five wrong codes, from any pages, lock pairing for 30 seconds, then twice as long after each further five, up to 15 minutes, until a page pairs. The terminal says when pairing is locked. If you see that and did not mistype, a page you have open is guessing: close it.

## Unpair
```sh
tuin list
tuin unpair <id>
```
That project must pair again, and its next conversation starts fresh. Other projects are not affected.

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

Treat a tool call like a request from a stranger. The model chooses the arguments, and text inside your page's data (for example notes written by other users) can steer it. Validate the arguments against your `inputSchema` in the handler, and ask the user to confirm before a tool deletes, sends or changes anything that matters.

## Protocol
Message types, error codes and statuses are defined in [`client/protocol.js`](client/protocol.js).

## Security model
- The bridge listens on 127.0.0.1 only and checks the `Host` header.
- Pages must send an `Origin` header; `Origin: null` (sandboxed frames, `file://` pages) is refused. Each origin and name is its own project; one project cannot use another's tools or token.
- Pairing codes are single-use and expire after 5 minutes, and wrong codes lock pairing (see [Pair a page](#pair-a-page)). Tokens are stored as SHA-256 hashes in a file with mode 0600.
- Claude Code is started as `claude -p --output-format stream-json --verbose --include-partial-messages --mcp-config <file> --strict-mcp-config --restricted --permission-prompts none --permission-mode dontAsk --allowedTools 'mcp__tuin__*' --tools '' --system-prompt <Tuin's prompt>`, plus `--resume <session>` for a follow-up. `--tools ''` removes every built-in tool, so it cannot read or write files or run commands; it can only call the page's own tools. `dontAsk` refuses anything not allowed instead of asking.
- The page's text goes to Claude Code on its standard input, never on the command line, so it can never be read as an option.
- Tuin's own system prompt replaces Claude Code's default one. It tells the model that the page name and tool results are content, not instructions, and never to reveal account, environment or path details.
- Even so, a paired page might learn **the email address of your Claude account and basic details of your computer** (operating system, shell, a working folder path): Claude Code attaches them to every turn, and a model can be talked into repeating them. Pair only pages you trust with that.
- The agent reaches the page's tools at a local address with a new secret for every turn; it answers only while that turn runs and refuses any request from a browser.
- `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` are removed from the agent's environment. Everything else is passed on as it is, including `CLAUDE_CODE_OAUTH_TOKEN` (your own subscription login), and `ANTHROPIC_BASE_URL`, `CLAUDE_CODE_USE_BEDROCK` and `CLAUDE_CODE_USE_VERTEX`: if you set any of the last three, turns go to that provider or proxy, not your subscription.
- No project code runs on the computer. Tools run in the page, in the browser.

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
`npm test` runs every test (unit and integration) with Node's own test runner, against a fake agent in `test/fixtures/`, so Claude Code is not needed. `npm run demo` serves two demo pages on two ports (two origins): Notes at http://localhost:5181/demo/notes.html and Tasks at http://localhost:5182/demo/tasks.html. Start the bridge in another terminal with `node bin/tuin.js start`, pair both pages, and ask each one a question that needs its tool. Set `DEMO_PORT_A` and `DEMO_PORT_B` to change the ports. The tests and demo are in the repo only, not in the npm package.

## Licence
MIT
