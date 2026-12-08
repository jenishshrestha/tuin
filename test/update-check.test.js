import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkForUpdate, isNewer, CHECK_INTERVAL_MS } from '../src/update-check.js';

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

test('the same or an older version reports nothing', async (t) => {
  const home = tempHome(t);
  assert.equal(await checkForUpdate({ current: '0.3.0', home, env: {}, getLatest: registry('0.3.0') }), null);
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
