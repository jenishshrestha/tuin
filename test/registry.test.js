import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { Registry, PAIRING_TTL_MS, TOUCH_INTERVAL_MS, projectIdFor } from '../src/registry.js';

const T0 = Date.UTC(2026, 5, 1);

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tuin-reg-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'projects.json');
  const state = { clock: T0 };
  const reg = new Registry(file, { now: () => state.clock });
  const id = projectIdFor('http://a.test', 'App A');
  const otherId = projectIdFor('http://b.test', 'App B');
  const raw = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  return { dir, file, state, reg, id, otherId, raw };
}

function issue(s) {
  return s.reg.issueToken(s.id, { name: 'App A', origin: 'http://a.test' });
}

function writeLegacy(s, token) {
  fs.writeFileSync(
    s.file,
    JSON.stringify({
      [s.id]: {
        name: 'App A',
        origin: 'http://a.test',
        tokenHash: createHash('sha256').update(token).digest('hex'),
        pairedAt: '2026-01-01T00:00:00.000Z',
      },
    }),
  );
}

test('issueToken then check is ok', (t) => {
  const s = setup(t);
  const token = issue(s);
  assert.equal(s.reg.check(s.id, token), 'ok');
  assert.equal(s.reg.verifyToken(s.id, token), true);
  assert.equal(s.reg.check(s.id, 'other'), 'mismatch');
  assert.equal(s.reg.verifyToken(s.id, 'other'), false);
  assert.equal(s.reg.check('nope', token), 'missing');
  assert.equal(s.reg.check(s.id, ''), 'missing');
});

test('check returns expired after the TTL and removes it', (t) => {
  const s = setup(t);
  const token = issue(s);
  s.state.clock = T0 + PAIRING_TTL_MS + 1;
  assert.equal(s.reg.check(s.id, token), 'expired');
  assert.equal(s.reg.list().find((e) => e.id === s.id), undefined);
  assert.equal(s.reg.check(s.id, token), 'missing');
});

test('touch keeps a pairing alive', (t) => {
  const s = setup(t);
  const token = issue(s);
  s.state.clock = T0 + PAIRING_TTL_MS - 1000;
  s.reg.touch(s.id);
  s.state.clock = T0 + PAIRING_TTL_MS + 1000;
  assert.equal(s.reg.check(s.id, token), 'ok');
});

test('touch writes at most once per interval', (t) => {
  const s = setup(t);
  issue(s);
  s.state.clock = T0 + 1;
  s.reg.touch(s.id);
  const first = s.raw()[s.id].lastUsedAt;
  assert.equal(first, new Date(T0 + 1).toISOString());
  s.state.clock = T0 + 2;
  s.reg.touch(s.id);
  assert.equal(s.raw()[s.id].lastUsedAt, first);
  s.state.clock = T0 + TOUCH_INTERVAL_MS + 2;
  s.reg.touch(s.id);
  assert.notEqual(s.raw()[s.id].lastUsedAt, first);
});

test('touch after remove does not bring a record back', (t) => {
  const s = setup(t);
  issue(s);
  assert.equal(s.reg.remove(s.id), true);
  s.state.clock = T0 + TOUCH_INTERVAL_MS + 5;
  s.reg.touch(s.id);
  assert.equal(Object.hasOwn(s.raw(), s.id), false);
});

test('endPairing removes a matching token', (t) => {
  const s = setup(t);
  const token = issue(s);
  assert.equal(s.reg.endPairing(s.id, token), true);
  assert.equal(s.reg.check(s.id, token), 'missing');
});

test('endPairing with another token removes nothing', (t) => {
  const s = setup(t);
  const token = issue(s);
  assert.equal(s.reg.endPairing(s.id, 'wrong'), false);
  assert.equal(s.reg.endPairing(s.otherId, token), false);
  assert.equal(s.reg.endPairing(s.id, ''), false);
  assert.equal(s.reg.check(s.id, token), 'ok');
});

test('prepare dates 0.1.x records from now', (t) => {
  const s = setup(t);
  writeLegacy(s, 'known-token');
  s.state.clock = T0;
  assert.deepEqual(s.reg.prepare(), { migrated: 1, expired: 0 });
  const [entry] = s.reg.list();
  assert.equal(entry.activeSince, new Date(T0).toISOString());
  assert.equal(entry.lastUsedAt, null);
  assert.equal(s.reg.check(s.id, 'known-token'), 'ok');
});

test('an unprepared 0.1.x record is not expired', (t) => {
  const s = setup(t);
  writeLegacy(s, 'known-token');
  s.state.clock = T0 + 10 * PAIRING_TTL_MS;
  const [entry] = s.reg.list();
  assert.equal(entry.expired, false);
  assert.equal(entry.activeSince, undefined);
  assert.equal(entry.lastUsedAt, null);
  assert.equal(s.reg.check(s.id, 'known-token'), 'ok');
});

test('prepare removes expired records', (t) => {
  const s = setup(t);
  issue(s);
  s.state.clock = T0 + PAIRING_TTL_MS + 1;
  assert.deepEqual(s.reg.prepare(), { migrated: 0, expired: 1 });
  assert.deepEqual(s.reg.list(), []);
});

test('list returns lastUsedAt and activeSince', (t) => {
  const s = setup(t);
  issue(s);
  s.state.clock = T0 + 5;
  s.reg.touch(s.id);
  const [entry] = s.reg.list();
  assert.equal(entry.activeSince, new Date(T0).toISOString());
  assert.equal(entry.lastUsedAt, new Date(T0 + 5).toISOString());
  assert.equal(entry.expired, false);
  assert.equal(entry.name, 'App A');
  assert.equal(entry.origin, 'http://a.test');
});

test('a held lock makes a write wait', (t) => {
  const s = setup(t);
  const lock = `${s.file}.lock`;
  fs.writeFileSync(lock, '');
  const started = Date.now();
  assert.throws(() => issue(s), (err) => err.message.includes(lock));
  assert.ok(Date.now() - started >= 1800, 'waited about 2 s');
  const past = new Date(Date.now() - 60_000);
  fs.utimesSync(lock, past, past);
  const token = issue(s);
  assert.equal(s.reg.check(s.id, token), 'ok');
  assert.equal(fs.existsSync(lock), false);
});

test('files stay owner-only', (t) => {
  const s = setup(t);
  issue(s);
  assert.equal(fs.statSync(s.file).mode & 0o777, 0o600);
  assert.equal(fs.existsSync(`${s.file}.lock`), false);
});

function tmpFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tuin-reg-'));
  return path.join(dir, 'projects.json');
}

test('file holds a hash, never the token; file mode 0600', () => {
  const file = tmpFile();
  const reg = new Registry(file);
  const token = reg.issueToken('p1', { name: 'Notes', origin: 'http://localhost:5181' });
  const raw = fs.readFileSync(file, 'utf8');
  assert.ok(!raw.includes(token));
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('unknown project or empty token fails', () => {
  const reg = new Registry(tmpFile());
  assert.equal(reg.verifyToken('nope', 'abc'), false);
  reg.issueToken('p1', { name: 'Notes', origin: 'http://a' });
  assert.equal(reg.verifyToken('p1', ''), false);
  assert.equal(reg.verifyToken('p1', undefined), false);
});

test('projectIdFor is stable and differs by origin and by name', () => {
  const a = projectIdFor('http://localhost:5181', 'Notes');
  assert.equal(a, projectIdFor('http://localhost:5181', 'Notes'));
  assert.match(a, /^[0-9a-f]{12}$/);
  assert.notEqual(a, projectIdFor('http://localhost:5182', 'Notes'));
  assert.notEqual(a, projectIdFor('http://localhost:5181', 'Tasks'));
});

test('remove deletes only that project', () => {
  const reg = new Registry(tmpFile());
  const t1 = reg.issueToken('p1', { name: 'A', origin: 'http://a' });
  const t2 = reg.issueToken('p2', { name: 'B', origin: 'http://b' });
  assert.equal(reg.remove('p1'), true);
  assert.equal(reg.verifyToken('p1', t1), false);
  assert.equal(reg.verifyToken('p2', t2), true);
  assert.equal(reg.remove('p1'), false);
});
