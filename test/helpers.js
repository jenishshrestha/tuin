import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { webcrypto } from 'node:crypto';
import { WebSocket } from 'ws';
import { startBridge } from '../src/server.js';
import { PROTOCOL_VERSION, WS_PATH } from '../client/protocol.js';

// Node 18 has no global `crypto`; the browser package calls crypto.randomUUID() as browsers do.
globalThis.crypto ??= webcrypto;

// localStorage stand-in for the browser package.
export function memoryStorage(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
}

// A WebSocket class that sends `origin`, as a browser page at that origin would.
export const socketFor = (origin) =>
  class extends WebSocket {
    constructor(url) {
      super(url, { origin });
    }
  };

export const FAKE_CLAUDE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'fake-claude.js');

export function makeHome() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'lb-home-'));
}

export async function startTestBridge({ home = makeHome(), env = {}, ...options } = {}) {
  const logs = [];
  const bridge = await startBridge({
    port: 0,
    home,
    claudeBin: FAKE_CLAUDE,
    env: { ...process.env, ...env },
    log: (line) => logs.push(String(line)),
    ...options,
  });
  return { ...bridge, home, logs };
}

export async function connectPage(port, { origin, name, tools = [], token }) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${WS_PATH}`, { origin });
  const frames = [];
  const consumed = new Set();
  const waiters = [];

  ws.on('message', (data) => {
    let frame;
    try {
      frame = JSON.parse(String(data));
    } catch {
      return;
    }
    frames.push(frame);
    for (const w of [...waiters]) w.check();
  });

  await new Promise((resolve, reject) => {
    ws.once('open', resolve);
    ws.once('error', reject);
    ws.once('unexpected-response', (_req, res) => reject(new Error(`upgrade refused: ${res.statusCode}`)));
  });

  const send = (obj) => ws.send(JSON.stringify(obj));

  function next(type, timeoutMs = 5000) {
    return new Promise((resolve, reject) => {
      const waiter = {
        check() {
          const frame = frames.find((f) => f.t === type && !consumed.has(f));
          if (!frame) return;
          consumed.add(frame);
          clearTimeout(timer);
          waiters.splice(waiters.indexOf(waiter), 1);
          resolve(frame);
        },
      };
      const timer = setTimeout(() => {
        waiters.splice(waiters.indexOf(waiter), 1);
        reject(new Error(`timed out waiting for "${type}" frame; got: ${frames.map((f) => f.t).join(',')}`));
      }, timeoutMs);
      waiters.push(waiter);
      waiter.check();
    });
  }

  const hello = { t: 'hello', v: PROTOCOL_VERSION, project: { name, tools } };
  if (token !== undefined) hello.token = token;
  send(hello);

  return { ws, send, next, frames, close: () => ws.close() };
}
