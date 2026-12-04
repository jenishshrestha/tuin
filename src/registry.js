import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

export function projectIdFor(origin, name) {
  return createHash('sha256').update(`${origin}\n${name}`).digest('hex').slice(0, 12);
}

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

// Paired projects, read from disk on every call so `tuin unpair`
// in another terminal takes effect at once.
export class Registry {
  constructor(file) {
    this.file = file;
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

  issueToken(projectId, { name, origin }) {
    const token = randomBytes(32).toString('base64url');
    const data = this.read();
    data[projectId] = {
      name,
      origin,
      tokenHash: hashToken(token),
      pairedAt: new Date().toISOString(),
    };
    this.write(data);
    return token;
  }

  verifyToken(projectId, token) {
    if (typeof token !== 'string' || token.length === 0) return false;
    const record = this.read()[projectId];
    if (!record) return false;
    const stored = Buffer.from(record.tokenHash, 'hex');
    const given = Buffer.from(hashToken(token), 'hex');
    return stored.length === given.length && timingSafeEqual(stored, given);
  }

  list() {
    return Object.entries(this.read()).map(([id, r]) => ({
      id,
      name: r.name,
      origin: r.origin,
      pairedAt: r.pairedAt,
    }));
  }

  remove(projectId) {
    const data = this.read();
    if (!data[projectId]) return false;
    delete data[projectId];
    this.write(data);
    return true;
  }
}
