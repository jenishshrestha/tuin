# Tuin

A local bridge that lets any web project run AI turns on the user's own Claude Code, with the project's own tools, and no API key. Published on npm as `tuin-cli`; the command is `tuin`.

## Commands
- `npm test`: every test (node:test, unit and integration, no browser)
- `npm run demo`: serves the two demo pages at http://localhost:5181/demo/notes.html and http://localhost:5182/demo/tasks.html
- `node bin/tuin.js start`: runs the bridge in this terminal

## Layout
- `client/`: the browser package. No Node imports. `client/protocol.js` is the shared contract for both sides.
- `src/`: the daemon. `bin/`: the CLI. `demo/`: the demo pages. `test/`: tests, with `test/fixtures/fake-claude.js` as the fake agent.
- The npm package holds only what `files` in package.json lists: `bin`, `src`, `client`, README, LICENSE. Tests and demo stay in the repo.

## Rules
- ES modules, plain JavaScript, Node >= 18, one runtime dependency (`ws`). Ask before adding any dependency.
- Tests use `node:test` and `node:assert/strict`. Integration tests use a temporary `TUIN_HOME` and port 0.
- Commits follow Conventional Commits, authored with the GitHub noreply address in this repo's git config. No `Co-Authored-By` or other AI attribution lines in commits or pull requests. Never push.
- Security: the bridge listens on 127.0.0.1 only. Never give the agent file or shell tools: it calls only the page's own tools.
