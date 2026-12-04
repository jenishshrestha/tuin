import { randomInt, timingSafeEqual } from 'node:crypto';

export const CODE_TTL_MS = 5 * 60 * 1000;
export const MAX_WRONG_ATTEMPTS = 5;
export const LOCK_BASE_MS = 30 * 1000;
export const LOCK_MAX_MS = 15 * 60 * 1000;

// One code for the whole bridge. Wrong tries are counted across every connection: after
// MAX_WRONG_ATTEMPTS the code rotates and pairing locks, for twice as long each time,
// until a page pairs successfully.
export class PairingCodes {
  constructor({ now = Date.now, ttlMs = CODE_TTL_MS, onRotate = () => {}, onLock = () => {} } = {}) {
    this.now = now;
    this.ttlMs = ttlMs;
    this.onRotate = onRotate;
    this.onLock = onLock;
    this.wrong = 0;
    this.lockouts = 0;
    this.lockedUntil = 0;
    this.rotate();
  }

  rotate() {
    this.code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    this.expiresAt = this.now() + this.ttlMs;
    this.onRotate({ code: this.code, expiresAt: this.expiresAt });
  }

  current() {
    if (this.now() >= this.expiresAt) this.rotate();
    return { code: this.code, expiresAt: this.expiresAt };
  }

  // Milliseconds until pairing unlocks; 0 when it is open.
  lockedFor() {
    return Math.max(0, this.lockedUntil - this.now());
  }

  verify(candidate) {
    if (this.lockedFor() > 0) return false;
    if (this.now() >= this.expiresAt) this.rotate();
    const ok =
      typeof candidate === 'string' &&
      /^\d{6}$/.test(candidate) &&
      timingSafeEqual(Buffer.from(candidate), Buffer.from(this.code));
    if (ok) {
      this.wrong = 0;
      this.lockouts = 0;
      this.rotate();
      return true;
    }
    this.wrong += 1;
    if (this.wrong >= MAX_WRONG_ATTEMPTS) {
      this.wrong = 0;
      const ms = Math.min(LOCK_BASE_MS * 2 ** this.lockouts, LOCK_MAX_MS);
      this.lockouts += 1;
      this.lockedUntil = this.now() + ms;
      this.onLock(ms);
      this.rotate();
    }
    return false;
  }
}
