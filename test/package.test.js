import { test } from 'node:test';
import assert from 'node:assert/strict';

// Imports by package name resolve through "exports" in package.json, as a bundler would.
test('the browser package can be imported from tuin-cli', async () => {
  const client = await import('tuin-cli/client');
  assert.equal(typeof client.createBridgeClient, 'function');
  assert.equal(typeof (await import('tuin-cli/client/pairing-dialog')).mountPairingDialog, 'function');
  assert.equal(typeof (await import('tuin-cli/client/protocol')).PROTOCOL_VERSION, 'number');
  // Paths with the file name keep working.
  assert.equal((await import('tuin-cli/client/index.js')).createBridgeClient, client.createBridgeClient);
});
