# Tuin

- Install: `npm ci`. Test: `npm test` (Node's built-in runner, files in `test/*.test.js`).
- ESM only, Node 18 or newer, no build step, no runtime dependency beyond `ws`.
- `client/` has no Node imports: apps copy it and browsers load it unchanged.
- Never remove or rename anything in `client/protocol.js`; apps run frozen copies of the client.
- Tests start the bridge on port 0 with a temp home; never use `~/.tuin`.
