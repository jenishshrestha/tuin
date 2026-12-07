import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Registry, projectIdFor } from '../src/registry.js';

function tmpFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lb-reg-'));
  return path.join(dir, 'projects.json');
}

test('issued token verifies, wrong token does not', () => {
  const reg = new Registry(tmpFile());
  const token = reg.issueToken('p1', { name: 'Notes', origin: 'http://localhost:5181' });
  assert.equal(reg.verifyToken('p1', token), true);
  assert.equal(reg.verifyToken('p1', token + 'x'), false);
  assert.equal(reg.verifyToken('p2', token), false);
});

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
