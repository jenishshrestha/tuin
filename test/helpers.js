import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket } from 'ws';
import { startBridge } from '../src/server.js';
import { projectIdFor } from '../src/registry.js';
import { createBridgeClient } from './fixtures/client-0.1/index.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const FAKE_CLAUDE = path.join(here, 'fixtures', 'fake-claude.js');

export async function startTestBridge({ now, helloTimeoutMs, codeCheckMs } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tuin-test-'));
  const logs = [];
  const bridge = await startBridge({
    port: 0,
    home,
    claudeBin: FAKE_CLAUDE,
    log: (line) => logs.push(line),
    ...(now ? { now } : {}),
    ...(helloTimeoutMs ? { helloTimeoutMs } : {}),
    ...(codeCheckMs ? { codeCheckMs } : {}),
  });
  const close = async () => {
    await bridge.close();
    fs.rmSync(home, { recursive: true, force: true });
  };
  return { bridge, port: bridge.port, home, logs, close };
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

// localStorage-shaped wrapper around a Map, which the 0.1.0 client needs.
export function memoryStorage(map = new Map()) {
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: (k) => { map.delete(k); },
  };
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
