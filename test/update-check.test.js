import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { checkForUpdate, fetchLatest, isNewer, CHECK_INTERVAL_MS } from '../src/update-check.js';

// A local stand-in for the registry on port 0; `handler` decides how it answers.
async function standIn(t, handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return `http://127.0.0.1:${server.address().port}/tuin-cli/latest`;
}

// fetchLatest with a short deadline; also returns how long it took.
async function lookup(url) {
  const started = Date.now();
  const result = await fetchLatest({ url, timeoutMs: 300 });
  return { result, ms: Date.now() - started };
}

function tempHome(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tuin-update-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

// A fake registry lookup that counts its calls.
function registry(answer) {
  const fake = async () => {
    fake.calls += 1;
    if (answer instanceof Error) throw answer;
    return answer;
  };
  fake.calls = 0;
  return fake;
}

test('isNewer compares release versions and ignores pre-releases', () => {
  assert.equal(isNewer('0.4.0', '0.3.0'), true);
  assert.equal(isNewer('1.0.0', '0.9.9'), true);
  assert.equal(isNewer('0.3.10', '0.3.9'), true);
  assert.equal(isNewer('0.3.0', '0.3.0'), false);
  assert.equal(isNewer('0.2.9', '0.3.0'), false);
  assert.equal(isNewer('0.5.0-beta.1', '0.3.0'), false);
  assert.equal(isNewer('nonsense', '0.3.0'), false);
});

test('a newer version on npm is reported and remembered', async (t) => {
  const home = tempHome(t);
  const getLatest = registry('0.4.0');
  assert.equal(await checkForUpdate({ current: '0.3.0', home, env: {}, now: () => 1000, getLatest }), '0.4.0');
  assert.equal(getLatest.calls, 1);
  const saved = JSON.parse(fs.readFileSync(path.join(home, 'update-check.json'), 'utf8'));
  assert.deepEqual(saved, { checkedAt: 1000, latest: '0.4.0' });
  assert.equal(fs.statSync(path.join(home, 'update-check.json')).mode & 0o777, 0o600);
});

test('npm is asked at most once a day', async (t) => {
  const home = tempHome(t);
  let clock = 1000;
  const getLatest = registry('0.4.0');
  await checkForUpdate({ current: '0.3.0', home, env: {}, now: () => clock, getLatest });
  clock += CHECK_INTERVAL_MS - 1;
  assert.equal(await checkForUpdate({ current: '0.3.0', home, env: {}, now: () => clock, getLatest }), '0.4.0');
  assert.equal(getLatest.calls, 1);
  clock += 2;
  await checkForUpdate({ current: '0.3.0', home, env: {}, now: () => clock, getLatest });
  assert.equal(getLatest.calls, 2);
});

test('a remembered version is not reported once this Tuin has caught up', async (t) => {
  const home = tempHome(t);
  await checkForUpdate({ current: '0.3.0', home, env: {}, now: () => 1000, getLatest: registry('0.4.0') });
  assert.equal(await checkForUpdate({ current: '0.4.0', home, env: {}, now: () => 2000, getLatest: registry('0.4.0') }), null);
});

test('TUIN_NO_UPDATE_CHECK turns the check off', async (t) => {
  const home = tempHome(t);
  const getLatest = registry('0.4.0');
  assert.equal(await checkForUpdate({ current: '0.3.0', home, env: { TUIN_NO_UPDATE_CHECK: '1' }, getLatest }), null);
  assert.equal(getLatest.calls, 0);
  assert.equal(fs.existsSync(path.join(home, 'update-check.json')), false);
});

test('a failed lookup reports nothing, remembers nothing and does not throw', async (t) => {
  const home = tempHome(t);
  assert.equal(await checkForUpdate({ current: '0.3.0', home, env: {}, getLatest: registry(new Error('offline')) }), null);
  assert.equal(await checkForUpdate({ current: '0.3.0', home, env: {}, getLatest: registry(null) }), null);
  assert.equal(fs.existsSync(path.join(home, 'update-check.json')), false);
});

test('a damaged cache file is ignored', async (t) => {
  const home = tempHome(t);
  fs.writeFileSync(path.join(home, 'update-check.json'), '{not json');
  const getLatest = registry('0.4.0');
  assert.equal(await checkForUpdate({ current: '0.3.0', home, env: {}, getLatest }), '0.4.0');
  assert.equal(getLatest.calls, 1);
});

test('a cache dated in the future is not trusted', async (t) => {
  const home = tempHome(t);
  fs.writeFileSync(path.join(home, 'update-check.json'), JSON.stringify({ checkedAt: 1000 + 1e10, latest: '0.3.0' }));
  const getLatest = registry('0.4.0');
  assert.equal(await checkForUpdate({ current: '0.3.0', home, env: {}, now: () => 1000, getLatest }), '0.4.0');
  assert.equal(getLatest.calls, 1);
});

test('fetchLatest reads the version from a normal answer', async (t) => {
  const url = await standIn(t, (req, res) => res.end(JSON.stringify({ name: 'tuin-cli', version: '9.9.9' })));
  assert.equal((await lookup(url)).result, '9.9.9');
});

test('fetchLatest gives null for a 404, a broken body or a version that is not a string', async (t) => {
  for (const [status, body] of [[404, '{"version":"9.9.9"}'], [200, '{not json'], [200, '{"version":5}']]) {
    const url = await standIn(t, (req, res) => { res.statusCode = status; res.end(body); });
    assert.equal((await lookup(url)).result, null, `${status} ${body}`);
  }
});

test('fetchLatest gives null when nothing listens', async () => {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  assert.equal((await lookup(`http://127.0.0.1:${port}/`)).result, null);
});

test('fetchLatest gives up at its deadline when the server stalls, mid-body or before answering', async (t) => {
  const beforeHeaders = await standIn(t, () => {});
  const midBody = await standIn(t, (req, res) => res.write('{"version":'));
  for (const url of [beforeHeaders, midBody]) {
    const { result, ms } = await lookup(url);
    assert.equal(result, null);
    assert.ok(ms < 1500, `took ${ms} ms`);
  }
});

test('fetchLatest gives up at its deadline when the server drips bytes', async (t) => {
  const url = await standIn(t, (req, res) => {
    res.write(' ');
    const timer = setInterval(() => res.write(' '), 20);
    res.on('close', () => clearInterval(timer));
  });
  const { result, ms } = await lookup(url);
  assert.equal(result, null);
  assert.ok(ms < 1500, `took ${ms} ms`);
});

test('fetchLatest stops reading a body that is too large', async (t) => {
  const url = await standIn(t, (req, res) => res.end(`{"version":"9.9.9","pad":"${'x'.repeat(200_000)}"}`));
  assert.equal((await lookup(url)).result, null);
});
