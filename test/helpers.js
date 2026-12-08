import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { webcrypto } from 'node:crypto';
import { WebSocket } from 'ws';
import { startBridge } from '../src/server.js';
import { projectIdFor } from '../src/registry.js';
import { PROTOCOL_VERSION, WS_PATH } from '../client/protocol.js';
import { createBridgeClient } from './fixtures/client-0.1/index.js';

// Node 18 has no global `crypto`; the browser package calls crypto.randomUUID() as browsers do.
globalThis.crypto ??= webcrypto;

const here = path.dirname(fileURLToPath(import.meta.url));
export const FAKE_CLAUDE = path.join(here, 'fixtures', 'fake-claude.js');

// localStorage stand-in for the browser package. `initial` is a Map (shared with the caller) or a
// plain object.
export function memoryStorage(initial = {}) {
  const m = initial instanceof Map ? initial : new Map(Object.entries(initial));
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

// Temp homes are removed when the test process exits, so a test may restart a bridge on the same home.
const homes = [];
process.on('exit', () => {
  for (const h of homes) fs.rmSync(h, { recursive: true, force: true });
});
export function makeHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tuin-test-'));
  homes.push(home);
  return home;
}

// Options go to startBridge (`now`, `helloTimeoutMs`, `codeCheckMs`, `turnTimeoutMs`, ...). The result
// is the bridge itself (port, close, pendingRequests, renewCodes) plus `bridge`, `home` and `logs`.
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
  return { ...bridge, bridge, home, logs };
}

// A raw connection with a chosen Origin. `frames` holds every frame received, in order.
export function connect(port, origin) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { origin });
  const frames = [];
  const waiters = [];
  const conn = { ws, frames, origin };
  ws.on('message', (data) => {
    const frame = JSON.parse(String(data));
    frames.push(frame);
    for (const w of [...waiters]) w.check();
  });
  ws.on('error', () => {});
  conn.closed = new Promise((resolve) => ws.on('close', resolve));
  conn.opened = new Promise((resolve) => {
    ws.on('open', resolve);
    ws.on('close', resolve);
  });
  conn.send = (obj) => {
    const text = JSON.stringify(obj);
    if (ws.readyState === WebSocket.OPEN) ws.send(text);
    else conn.opened.then(() => ws.readyState === WebSocket.OPEN && ws.send(text));
  };
  // Resolves with the next unread frame of that type; frames are consumed in order per type.
  const taken = new Set();
  conn.next = (type, ms = 2000) => new Promise((resolve, reject) => {
    const waiter = {
      check: () => {
        const i = frames.findIndex((f, idx) => f.t === type && !taken.has(idx));
        if (i === -1) return;
        taken.add(i);
        clearTimeout(timer);
        waiters.splice(waiters.indexOf(waiter), 1);
        resolve(frames[i]);
      },
    };
    const timer = setTimeout(() => {
      waiters.splice(waiters.indexOf(waiter), 1);
      reject(new Error(`no ${type} frame within ${ms} ms; got ${JSON.stringify(frames.map((f) => f.t))}`));
    }, ms);
    waiters.push(waiter);
    waiter.check();
  });
  return conn;
}

export function hello(conn, name, extra = {}) {
  conn.send({ t: 'hello', v: 1, project: { name, tools: [] }, ...extra });
}

export function codeFor(bridge, origin, name) {
  const id = projectIdFor(origin, name);
  return bridge.pendingRequests().find((r) => r.projectId === id)?.code;
}

export async function pairPage({ port, bridge }, origin, name) {
  const conn = connect(port, origin);
  hello(conn, name);
  await conn.next('pair-required');
  const code = codeFor(bridge, origin, name);
  conn.send({ t: 'pair', code });
  const { token } = await conn.next('paired');
  await conn.next('ready');
  return { conn, token, projectId: projectIdFor(origin, name) };
}

// The 0.1.0 client, with a chosen Origin and no reconnecting. `storage` may be a Map.
export function oldClient(port, origin, storage = new Map()) {
  const store = storage instanceof Map ? memoryStorage(storage) : storage;
  class OriginSocket extends WebSocket {
    constructor(url) {
      super(url, { origin });
    }
  }
  return createBridgeClient({ name: 'Notes', port, WebSocketImpl: OriginSocket, storage: store, reconnect: false });
}

// Opens a page, sends the hello at once and resolves when the socket is open.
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
