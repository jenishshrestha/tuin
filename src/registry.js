import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export const PAIRING_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const TOUCH_INTERVAL_MS = 60 * 60 * 1000;

const LOCK_RETRY_MS = 10;
const LOCK_WAIT_MS = 2000;
const LOCK_STALE_MS = 10_000;

export function projectIdFor(origin, name) {
  return createHash('sha256').update(`${origin}\n${name}`).digest('hex').slice(0, 12);
}

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function tokenMatches(record, token) {
  const stored = Buffer.from(String(record.tokenHash), 'hex');
  const given = Buffer.from(hashToken(token), 'hex');
  return stored.length === given.length && timingSafeEqual(stored, given);
}

// Paired projects, read from disk on every call so `tuin unpair`
// in another terminal takes effect at once. Every write happens under a
// lock file, re-reading the data inside it, so two processes cannot lose
// each other's changes.
export class Registry {
  constructor(file, { now = Date.now } = {}) {
    this.file = file;
    this.now = now;
  }

  read() {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch (err) {
      if (err.code === 'ENOENT') return {};
      throw err;
    }
  }

  write(data) {
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
    fs.chmodSync(this.file, 0o600);
  }

  withLock(fn) {
    const lockPath = `${this.file}.lock`;
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 });
    const deadline = Date.now() + LOCK_WAIT_MS;
    let fd;
    for (;;) {
      try {
        fd = fs.openSync(lockPath, 'wx', 0o600);
        break;
      } catch (err) {
        if (err.code !== 'EEXIST') throw err;
      }
      try {
        if (Date.now() - fs.statSync(lockPath).mtimeMs > LOCK_STALE_MS) {
          // Rename, not unlink: of two waiters that both see the stale lock, only one rename
          // succeeds, so the lock the other one then creates is never removed under it.
          const stale = `${lockPath}.stale.${process.pid}.${randomBytes(6).toString('hex')}`;
          fs.renameSync(lockPath, stale);
          fs.rmSync(stale, { force: true });
          continue;
        }
      } catch (err) {
        if (err.code === 'ENOENT') continue;
        throw err;
      }
      if (Date.now() >= deadline) {
        throw new Error('The Tuin registry is locked by another process: ' + lockPath);
      }
      sleep(LOCK_RETRY_MS);
    }
    try {
      return fn();
    } finally {
      fs.closeSync(fd);
      try {
        fs.unlinkSync(lockPath);
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
      }
    }
  }

  // A record with no activeSince is a 0.1.x record `prepare` has not seen:
  // never expired, so `tuin list` before the first start does not lie.
  isExpired(record) {
    if (!record.activeSince) return false;
    const last = Math.max(record.lastUsedAt ? Date.parse(record.lastUsedAt) || 0 : 0, Date.parse(record.activeSince) || 0);
    return this.now() - last > PAIRING_TTL_MS;
  }

  status(record, token) {
    if (typeof token !== 'string' || token.length === 0 || !record) return 'missing';
    if (!tokenMatches(record, token)) return 'mismatch';
    return this.isExpired(record) ? 'expired' : 'ok';
  }

  issueToken(projectId, { name, origin }) {
    const token = randomBytes(32).toString('base64url');
    const iso = new Date(this.now()).toISOString();
    this.withLock(() => {
      const data = this.read();
      data[projectId] = {
        name,
        origin,
        tokenHash: hashToken(token),
        pairedAt: iso,
        activeSince: iso,
        lastUsedAt: null,
      };
      this.write(data);
    });
    return token;
  }

  check(projectId, token) {
    return this.inspect(projectId, token).status;
  }

  // Like check, and also returns the record it read, so a caller that goes on to touch does not
  // read the file again.
  inspect(projectId, token) {
    const record = this.read()[projectId];
    const status = this.status(record, token);
    if (status === 'expired') {
      this.withLock(() => {
        const data = this.read();
        const current = data[projectId];
        if (current && current.tokenHash === record.tokenHash && this.isExpired(current)) {
          delete data[projectId];
          this.write(data);
        }
      });
    }
    return { status, record };
  }

  verifyToken(projectId, token) {
    return this.check(projectId, token) === 'ok';
  }

  // Records a turn start, at most once per TOUCH_INTERVAL_MS. Re-reads under
  // the lock and never recreates a record, so `tuin unpair` sticks.
  // `record` is what a caller just read, to spare a second read when no write is due.
  touch(projectId, record = this.read()[projectId]) {
    const due = (r) =>
      r && (!r.lastUsedAt || this.now() - Date.parse(r.lastUsedAt) >= TOUCH_INTERVAL_MS);
    if (!due(record)) return;
    this.withLock(() => {
      const data = this.read();
      if (!due(data[projectId])) return;
      data[projectId].lastUsedAt = new Date(this.now()).toISOString();
      this.write(data);
    });
  }

  endPairing(projectId, token) {
    return this.withLock(() => {
      const data = this.read();
      const status = this.status(data[projectId], token);
      if (status !== 'ok' && status !== 'expired') return false;
      delete data[projectId];
      this.write(data);
      return true;
    });
  }

  prepare() {
    return this.withLock(() => {
      const data = this.read();
      const iso = new Date(this.now()).toISOString();
      let migrated = 0;
      let expired = 0;
      for (const record of Object.values(data)) {
        if (!record.activeSince) {
          record.activeSince = iso;
          record.lastUsedAt = null;
          migrated += 1;
        }
      }
      for (const [id, record] of Object.entries(data)) {
        if (this.isExpired(record)) {
          delete data[id];
          expired += 1;
        }
      }
      if (migrated > 0 || expired > 0) this.write(data);
      return { migrated, expired };
    });
  }

  list() {
    return Object.entries(this.read()).map(([id, r]) => ({
      id,
      name: r.name,
      origin: r.origin,
      pairedAt: r.pairedAt,
      activeSince: r.activeSince,
      lastUsedAt: r.lastUsedAt ?? null,
      expired: this.isExpired(r),
    }));
  }

  remove(projectId) {
    return this.withLock(() => {
      const data = this.read();
      if (!data[projectId]) return false;
      delete data[projectId];
      this.write(data);
      return true;
    });
  }
}
