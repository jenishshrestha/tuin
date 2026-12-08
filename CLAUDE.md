# Tuin

A local bridge that lets any web project run AI turns on the user's own Claude Code, with the project's own tools, and no API key. Published on npm as `tuin-cli`; the command is `tuin`.

## Commands

- `npm ci`: installs the one dependency, once before the tests
- `npm test`: every test (node:test, unit and integration, no browser)
- `npm run demo`: serves the two demo pages at http://localhost:5181/demo/notes.html and http://localhost:5182/demo/tasks.html
- `node bin/tuin.js start`: runs the bridge in this terminal

## Layout

- `client/`: the browser package. No Node imports: apps copy it and browsers load it unchanged. `client/protocol.js` is the shared contract for both sides: never remove or rename anything in it, because apps run frozen copies of the client; it may only gain things.
- `src/`: the daemon. `bin/`: the CLI. `demo/`: the demo pages. `test/`: tests, with `test/fixtures/fake-claude.js` as the fake agent.
- The npm package holds only what `files` in package.json lists: `bin`, `src`, `client`, README, LICENSE. Tests and demo stay in the repo.

## Rules

- ES modules, plain JavaScript, Node >= 18, one runtime dependency (`ws`). Ask before adding any dependency.
- Tests use `node:test` and `node:assert/strict`. Integration tests start the bridge on port 0 with a temporary `TUIN_HOME`; never use `~/.tuin` or a fixed port.
- Commits follow Conventional Commits, authored with the GitHub noreply address in this repo's git config. No `Co-Authored-By` or other AI attribution lines in commits or pull requests. Never push.
- Security: the bridge listens on 127.0.0.1 only. Never give the agent file or shell tools: it calls only the page's own tools.

<!-- BEGIN:claude-behavior -->

# CLAUDE.md

Behavioral guidelines to reduce common LLM coding mistakes. Merge with project-specific instructions as needed.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:

- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:

- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:

- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:

- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:

```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

---

**These guidelines are working if:** fewer unnecessary changes in diffs, fewer rewrites due to overcomplication, and clarifying questions come before implementation rather than after mistakes.

---

<!-- END:claude-behavior -->
