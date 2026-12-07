import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { handleMcpMessage } from '../src/mcp.js';
import { makeHome } from './helpers.js';

const BIN = fileURLToPath(new URL('../bin/tuin.js', import.meta.url));
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const tuin = (...args) => execFileSync(process.execPath, [BIN, ...args], { encoding: 'utf8' });

test('tuin --version, -v and version print the version in package.json', () => {
  for (const flag of ['--version', '-v', 'version']) assert.equal(tuin(flag), `${version}\n`);
});

test('the help text names the version in package.json', () => {
  assert.equal(tuin('help').split('\n')[0], `tuin ${version}`);
});

test('tuin start names the version in package.json', async (t) => {
  const child = spawn(process.execPath, [BIN, 'start', '--port', '0'], {
    env: { ...process.env, TUIN_HOME: makeHome() },
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  t.after(() => child.kill());
  const firstLine = await new Promise((resolve, reject) => {
    let out = '';
    child.stdout.on('data', (chunk) => {
      out += chunk;
      if (out.includes('\n')) resolve(out.split('\n')[0]);
    });
    child.on('exit', (code) => reject(new Error(`tuin start exited with ${code}`)));
  });
  assert.match(firstLine, new RegExp(`^Tuin ${version.replaceAll('.', '\\.')}: `));
});

test('the MCP server reports the version in package.json', async () => {
  const r = await handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, { tools: [], callTool: async () => ({}) });
  assert.equal(r.result.serverInfo.version, version);
});
