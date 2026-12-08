import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { handleMcpMessage } from '../src/mcp.js';
import { makeHome } from './helpers.js';

const binPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'tuin.js');
const DAY = 24 * 60 * 60 * 1000;
const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const tuin = (...args) => execFileSync(process.execPath, [binPath, ...args], { encoding: 'utf8' });

function tempHome(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tuin-cli-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function record(name, fields) {
  return { name, origin: `https://${name.toLowerCase()}.test`, tokenHash: 'ab'.repeat(32), ...fields };
}

function runList(home, projects) {
  fs.writeFileSync(path.join(home, 'projects.json'), JSON.stringify(projects));
  const out = spawnSync(process.execPath, [binPath, 'list'], {
    env: { ...process.env, TUIN_HOME: home },
    encoding: 'utf8',
  });
  assert.equal(out.status, 0, out.stderr);
  return out.stdout.split('\n').filter(Boolean);
}

test('list shows last use', (t) => {
  const home = tempHome(t);
  const twoDaysAgo = new Date(Date.now() - 2 * DAY).toISOString();
  const weekAgo = new Date(Date.now() - 7 * DAY).toISOString();
  const lines = runList(home, {
    aaaaaaaaaaaa: record('Used', { pairedAt: weekAgo, activeSince: weekAgo, lastUsedAt: twoDaysAgo }),
    bbbbbbbbbbbb: record('Fresh', { pairedAt: weekAgo, activeSince: weekAgo, lastUsedAt: null }),
    cccccccccccc: record('Old', { pairedAt: weekAgo }),
  });
  assert.equal(lines.length, 3);
  assert.match(lines.find((l) => l.startsWith('aaaaaaaaaaaa')), new RegExp(`Used  https://used.test  last used ${twoDaysAgo.slice(0, 10)}$`));
  assert.match(lines.find((l) => l.startsWith('bbbbbbbbbbbb')), new RegExp(`not used since paired ${weekAgo.slice(0, 10)}$`));
  assert.match(lines.find((l) => l.startsWith('cccccccccccc')), /not used since the upgrade$/);
});

test('list says when a migrated pairing started counting', (t) => {
  const home = tempHome(t);
  const weekAgo = new Date(Date.now() - 7 * DAY).toISOString();
  const today = new Date().toISOString();
  const lines = runList(home, {
    dddddddddddd: record('Moved', { pairedAt: weekAgo, activeSince: today, lastUsedAt: null }),
  });
  assert.match(lines[0], new RegExp(`not used since the upgrade on ${today.slice(0, 10)}$`));
});

test('list marks expired pairings', (t) => {
  const home = tempHome(t);
  const old = new Date(Date.now() - 40 * DAY).toISOString();
  const lines = runList(home, {
    eeeeeeeeeeee: record('Lapsed', { pairedAt: old, activeSince: old, lastUsedAt: old }),
  });
  assert.match(lines[0], new RegExp(`last used ${old.slice(0, 10)}, expired$`));
});

// Starts `tuin start --port 0` and collects its stdout lines. The update check is off unless a
// test turns it on, so no test reaches npm.
async function startCli(t, { home = tempHome(t), env = { TUIN_NO_UPDATE_CHECK: '1' } } = {}) {
  const child = spawn(process.execPath, [binPath, 'start', '--port', '0'], {
    env: { ...process.env, TUIN_NO_UPDATE_CHECK: '', TUIN_HOME: home, ...env },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  t.after(() => {
    child.kill('SIGINT');
  });
  const lines = [];
  const waiters = [];
  let buffer = '';
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    const parts = buffer.split('\n');
    buffer = parts.pop();
    lines.push(...parts);
    for (const w of [...waiters]) w();
  });
  const waitFor = (re, ms = 15000) =>
    new Promise((resolve, reject) => {
      const check = () => {
        const line = lines.find((l) => re.test(l));
        if (!line) return false;
        waiters.splice(waiters.indexOf(check), 1);
        clearTimeout(timer);
        resolve(line);
        return true;
      };
      const timer = setTimeout(() => {
        waiters.splice(waiters.indexOf(check), 1);
        reject(new Error(`No line matching ${re} in: ${JSON.stringify(lines)}`));
      }, ms);
      waiters.push(check);
      check();
    });
  const listening = await waitFor(/Listening on http:\/\/127\.0\.0\.1:(\d+)/);
  const port = Number(listening.match(/:(\d+)$/)[1]);
  await waitFor(/Press Enter to list every pending code\./);
  return { child, port, lines, waitFor };
}

test('Enter lists pending codes', async (t) => {
  const { child, port, waitFor } = await startCli(t);
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin: 'https://a.test' });
  t.after(() => ws.close());
  ws.on('error', () => {});
  const paired = new Promise((resolve) => {
    ws.on('message', (data) => {
      if (JSON.parse(String(data)).t === 'pair-required') resolve();
    });
  });
  ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', v: 1, project: { name: 'Notes', tools: [] } })));
  await paired;
  child.stdin.write('\n');
  const line = await waitFor(/^\d{6} {2}"Notes" {2}https:\/\/a\.test {2}\(expires in \d+ min\)$/);
  assert.ok(line);
});

test('Enter lists every pending code, newest first', async (t) => {
  const { child, port, lines, waitFor } = await startCli(t);
  const count = 25;
  for (let i = 0; i < count; i += 1) {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin: `https://o${i}.test` });
    t.after(() => ws.close());
    ws.on('error', () => {});
    const ready = new Promise((resolve) => {
      ws.on('message', (data) => {
        if (JSON.parse(String(data)).t === 'pair-required') resolve();
      });
    });
    ws.on('open', () => ws.send(JSON.stringify({ t: 'hello', v: 1, project: { name: 'Notes', tools: [] } })));
    await ready;
  }
  child.stdin.write('\n');
  await waitFor(/^\d{6} {2}"Notes" {2}https:\/\/o0\.test /);
  const listed = lines.filter((l) => /^\d{6} {2}"Notes" {2}https:\/\/o\d+\.test /.test(l));
  assert.equal(listed.length, count);
  assert.ok(listed[0].includes(`https://o${count - 1}.test`), listed[0]);
  assert.ok(listed.at(-1).includes('https://o0.test'));
  assert.ok(!lines.some((l) => /and \d+ more/.test(l)));
});

test('tuin start tells the user about a newer version', async (t) => {
  const home = tempHome(t);
  // Today's check already found 99.0.0, so start reads it from the cache and never reaches npm.
  fs.writeFileSync(path.join(home, 'update-check.json'), JSON.stringify({ checkedAt: Date.now(), latest: '99.0.0' }));
  const { waitFor } = await startCli(t, { home, env: {} });
  assert.ok(await waitFor(/^Tuin 99\.0\.0 is available \(you have \d+\.\d+\.\d+\): npm i -g tuin-cli@latest$/));
});

test('Enter with nothing pending', async (t) => {
  const { child, waitFor } = await startCli(t);
  child.stdin.write('\n');
  assert.ok(await waitFor(/^No page is waiting for a code\.$/));
});

test('tuin --version, -v and version print the version in package.json', () => {
  for (const flag of ['--version', '-v', 'version']) assert.equal(tuin(flag), `${version}\n`);
});

test('the help text names the version in package.json', () => {
  assert.equal(tuin('help').split('\n')[0], `tuin ${version}`);
});

test('tuin start names the version in package.json', async (t) => {
  const child = spawn(process.execPath, [binPath, 'start', '--port', '0'], {
    env: { ...process.env, TUIN_HOME: makeHome(), TUIN_NO_UPDATE_CHECK: '1' },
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
