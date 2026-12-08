import { randomInt, timingSafeEqual } from 'node:crypto';

export const CODE_TTL_MS = 5 * 60 * 1000;
export const ORIGIN_MAX_WRONG = 5;
export const LOCK_BASE_MS = 30 * 1000;
export const LOCK_MAX_MS = 15 * 60 * 1000;
export const ORIGIN_WRONG_PER_HOUR = 8;
export const GLOBAL_WRONG_PER_HOUR = 20;
export const ANNOUNCE_PER_MINUTE = 6;

const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;

// A code per asking app (origin + name), checked per origin. Wrong tries are counted per
// origin, which locks it for twice as long each time; a machine-wide hourly cap pauses
// pairing for everyone when wrong codes come from many origins. A wrong guess never
// changes a code. Everything is in memory: a restart clears the locks.
export class PairingGate {
  // `isWaiting(projectId)` says whether an app still has a page waiting for a code: an app
  // that does not is skipped when a slot is handed on.
  constructor({ now = Date.now, onLock = () => {}, onPause = () => {}, isWaiting = () => true } = {}) {
    this.now = now;
    this.isWaiting = isWaiting;
    this.waiters = new Map(); // origin -> projectIds refused a code, in the order they asked
    this.onLock = onLock;
    this.onPause = onPause;
    this.codes = new Map(); // projectId -> { code, origin, name, expiresAt }
    this.originCodes = new Map(); // origin -> projectId holding its code
    this.origins = new Map(); // origin -> { wrong, lockouts, lockedUntil, times }
    this.globalTimes = [];
    this.pausedUntil = 0;
  }

  live(entry) {
    return entry !== undefined && this.now() < entry.expiresAt;
  }

  // True while a live code holds the origin's slot.
  originBusy(origin) {
    const holder = this.originCodes.get(origin);
    return holder !== undefined && this.live(this.codes.get(holder));
  }

  enqueue(origin, projectId) {
    const queue = this.waiters.get(origin) ?? [];
    if (!queue.includes(projectId)) queue.push(projectId);
    this.waiters.set(origin, queue);
  }

  dequeue(origin, projectId) {
    const queue = this.waiters.get(origin);
    if (!queue) return;
    const rest = queue.filter((id) => id !== projectId);
    if (rest.length > 0) this.waiters.set(origin, rest);
    else this.waiters.delete(origin);
  }

  // The first app refused a code that still has a page waiting, or undefined.
  nextWaiter(origin, asker) {
    const queue = this.waiters.get(origin);
    if (!queue) return undefined;
    const alive = queue.filter((id) => id === asker || this.isWaiting(id));
    if (alive.length > 0) this.waiters.set(origin, alive);
    else this.waiters.delete(origin);
    return alive[0];
  }

  dropCode(projectId) {
    const entry = this.codes.get(projectId);
    if (!entry) return;
    this.codes.delete(projectId);
    if (this.originCodes.get(entry.origin) === projectId) this.originCodes.delete(entry.origin);
  }

  // Keep only the wrong-code times from the last hour.
  prune(times) {
    const cutoff = this.now() - HOUR_MS;
    while (times.length > 0 && times[0] <= cutoff) times.shift();
  }

  codeFor(projectId, { origin, name }) {
    const own = this.codes.get(projectId);
    if (this.live(own)) {
      return { code: own.code, expiresAt: own.expiresAt, fresh: false };
    }
    if (own) this.dropCode(projectId);
    const holder = this.originCodes.get(origin);
    if (holder !== undefined) {
      if (this.live(this.codes.get(holder))) {
        this.enqueue(origin, projectId);
        return null;
      }
      this.dropCode(holder);
    }
    // A freed slot goes to an app that asked while it was held before the app that held it.
    const next = this.nextWaiter(origin, projectId);
    if (next !== undefined && next !== projectId) {
      this.enqueue(origin, projectId);
      return null;
    }
    this.dequeue(origin, projectId);
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const expiresAt = this.now() + CODE_TTL_MS;
    this.codes.set(projectId, { code, origin, name, expiresAt });
    this.originCodes.set(origin, projectId);
    return { code, expiresAt, fresh: true };
  }

  verify(projectId, origin, candidate) {
    const now = this.now();
    if (this.pausedUntil > now) {
      return { ok: false, reason: 'paused', retryInMs: this.pausedUntil - now };
    }
    const state = this.origins.get(origin);
    if (state && state.lockedUntil > now) {
      return { ok: false, reason: 'locked', retryInMs: state.lockedUntil - now };
    }
    const entry = this.codes.get(projectId);
    if (!this.live(entry) || entry.origin !== origin) {
      return { ok: false, reason: 'no-code', retryInMs: 0 };
    }
    const match =
      typeof candidate === 'string' &&
      /^\d{6}$/.test(candidate) &&
      timingSafeEqual(Buffer.from(candidate), Buffer.from(entry.code));
    if (match) {
      this.dropCode(projectId);
      if (state) {
        state.wrong = 0;
        state.lockouts = 0;
      }
      return { ok: true };
    }
    return this.countWrong(origin);
  }

  countWrong(origin) {
    const now = this.now();
    let state = this.origins.get(origin);
    if (!state) {
      state = { wrong: 0, lockouts: 0, lockedUntil: 0, times: [] };
      this.origins.set(origin, state);
    }
    this.prune(state.times);
    this.prune(this.globalTimes);
    state.wrong += 1;
    state.times.push(now);
    this.globalTimes.push(now);

    let lockUntil = state.lockedUntil;
    if (state.wrong >= ORIGIN_MAX_WRONG) {
      state.wrong = 0;
      const ms = Math.min(LOCK_BASE_MS * 2 ** state.lockouts, LOCK_MAX_MS);
      state.lockouts += 1;
      lockUntil = Math.max(lockUntil, now + ms);
    }
    if (state.times.length >= ORIGIN_WRONG_PER_HOUR) {
      lockUntil = Math.max(lockUntil, state.times[0] + HOUR_MS);
    }
    if (lockUntil > state.lockedUntil) {
      state.lockedUntil = lockUntil;
      this.onLock(origin, lockUntil - now);
    }

    if (this.globalTimes.length >= GLOBAL_WRONG_PER_HOUR) {
      const pauseUntil = this.globalTimes[0] + HOUR_MS;
      if (pauseUntil > this.pausedUntil) {
        this.pausedUntil = pauseUntil;
        this.onPause(pauseUntil - now);
      }
    }

    const retryInMs = Math.max(0, state.lockedUntil - now, this.pausedUntil - now);
    return { ok: false, reason: 'wrong', retryInMs };
  }

  release(projectId) {
    this.dropCode(projectId);
    for (const origin of [...this.waiters.keys()]) this.dequeue(origin, projectId);
  }

  // Drops expired codes and returns their project ids. Forgets origins that hold no lock
  // and no recent wrong code, so memory does not grow with an attacker's origins.
  expire() {
    const now = this.now();
    const expired = [];
    for (const [projectId, entry] of this.codes) {
      if (now >= entry.expiresAt) expired.push(projectId);
    }
    for (const projectId of expired) this.dropCode(projectId);
    for (const origin of [...this.waiters.keys()]) this.nextWaiter(origin, undefined); // forget gone apps
    this.prune(this.globalTimes);
    for (const [origin, state] of this.origins) {
      this.prune(state.times);
      if (state.lockedUntil <= now && state.times.length === 0) this.origins.delete(origin);
    }
    return expired;
  }

  // Live codes, oldest first.
  pending() {
    const out = [];
    for (const [projectId, entry] of this.codes) {
      if (!this.live(entry)) continue;
      out.push({
        projectId,
        origin: entry.origin,
        name: entry.name,
        code: entry.code,
        expiresAt: entry.expiresAt,
      });
    }
    return out;
  }
}

// Pairing requests printed to the terminal, at most `perMinute` a minute. Requests held
// back are counted and reported once by flush().
export class RequestAnnouncer {
  constructor({ log, now = Date.now, perMinute = ANNOUNCE_PER_MINUTE }) {
    this.log = log;
    this.now = now;
    this.perMinute = perMinute;
    this.printed = [];
    this.held = 0;
    this.lastSummaryAt = -Infinity;
  }

  announce(lines) {
    const now = this.now();
    while (this.printed.length > 0 && this.printed[0] <= now - MINUTE_MS) this.printed.shift();
    if (this.printed.length >= this.perMinute) {
      this.held += 1;
      return false;
    }
    for (const line of lines) this.log(line);
    this.printed.push(now);
    return true;
  }

  flush() {
    const now = this.now();
    if (this.held === 0 || now - this.lastSummaryAt < MINUTE_MS) return;
    const n = this.held;
    this.log(
      `${n} more pairing request${n === 1 ? ' was' : 's were'} held back. Press Enter in this terminal to list every pending code.`,
    );
    this.held = 0;
    this.lastSummaryAt = now;
  }
}
