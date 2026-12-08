// Once a day, `tuin start` asks npm for the latest published version, so a user on an old Tuin
// hears about a new one. Only the package's public metadata is fetched; nothing about the user
// is sent. TUIN_NO_UPDATE_CHECK=1 turns it off. Any failure is silent: an offline start never waits.
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';

export const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const LATEST_URL = 'https://registry.npmjs.org/tuin-cli/latest';
const TIMEOUT_MS = 2000;
const MAX_BYTES = 64 * 1024;
const RELEASE = /^(\d+)\.(\d+)\.(\d+)$/;

// True when `latest` is a release (no pre-release tag) above `current`.
export function isNewer(latest, current) {
  const a = RELEASE.exec(String(latest));
  const b = RELEASE.exec(String(current).split('-')[0]);
  if (!a || !b) return false;
  for (let i = 1; i <= 3; i += 1) {
    if (Number(a[i]) !== Number(b[i])) return Number(a[i]) > Number(b[i]);
  }
  return false;
}

// The latest published version, or null on any failure. One deadline covers the whole lookup,
// connect to last byte, and the body is capped: the real answer is about 2 KB.
export function fetchLatest({ url = LATEST_URL, timeoutMs = TIMEOUT_MS } = {}) {
  return new Promise((resolve) => {
    let req;
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      req?.destroy();
      resolve(value);
    };
    const deadline = setTimeout(() => finish(null), timeoutMs);
    deadline.unref();
    const client = url.startsWith('https:') ? https : http;
    req = client.get(url, { headers: { accept: 'application/json' } }, (res) => {
      if (res.statusCode !== 200) {
        finish(null);
        return;
      }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        body += chunk;
        if (body.length > MAX_BYTES) finish(null);
      });
      res.on('end', () => {
        try {
          const { version } = JSON.parse(body);
          finish(typeof version === 'string' ? version : null);
        } catch {
          finish(null);
        }
      });
      res.on('error', () => finish(null));
    });
    req.on('error', () => finish(null));
  });
}

// The newer version to tell the user about, or null.
export async function checkForUpdate({ current, home, env = process.env, now = Date.now, getLatest = fetchLatest }) {
  if (env.TUIN_NO_UPDATE_CHECK) return null;
  const file = path.join(home, 'update-check.json');
  try {
    let latest = null;
    try {
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      // A checkedAt in the future (a clock set back since) is not fresh, or it would hide releases.
      const age = now() - saved.checkedAt;
      if (age >= 0 && age < CHECK_INTERVAL_MS && typeof saved.latest === 'string') latest = saved.latest;
    } catch {
      // no cache, or a damaged one: ask npm
    }
    if (latest === null) {
      latest = await getLatest();
      if (typeof latest !== 'string') return null; // offline: try again next start
      fs.writeFileSync(file, JSON.stringify({ checkedAt: now(), latest }), { mode: 0o600 });
    }
    return isNewer(latest, current) ? latest : null;
  } catch {
    return null;
  }
}
