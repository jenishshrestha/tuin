// Browser package for tuin. No Node imports: runs unchanged in a browser, and in Node
// with an injected WebSocketImpl (and, on Node 18, a global crypto with randomUUID).
import {
  PROTOCOL_VERSION,
  DEFAULT_PORT,
  WS_PATH,
  FromPage,
  FromBridge,
  ErrorCode,
  Status,
} from './protocol.js';

const SETTLED = new Set([Status.READY, Status.PAIR_REQUIRED, Status.NOT_RUNNING, Status.INCOMPATIBLE]);
const RECONNECT_FIRST_MS = 2000;
const RECONNECT_MAX_MS = 30000;
const OPEN = 1;

function codedError(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

export function createBridgeClient({
  name,
  tools = [],
  port = DEFAULT_PORT,
  WebSocketImpl = globalThis.WebSocket,
  storage = globalThis.localStorage,
  reconnect = true,
} = {}) {
  const tokenKey = 'tuin:token:' + name;
  const listeners = new Set();
  const turns = new Map(); // turn id -> { resolve, onDelta, onStep, text }
  let waiters = []; // connect() resolvers
  let pairWaiter = null; // { resolve, reject }
  let ws = null;
  let gotFrame = false;
  let closed = false;
  let timer = null;
  let delay = RECONNECT_FIRST_MS;
  let status = Status.CONNECTING;

  const setStatus = (next) => {
    if (next === status) return;
    status = next;
    for (const fn of [...listeners]) {
      try {
        fn(next);
      } catch {
        // a listener's failure must not break the client
      }
    }
    if (SETTLED.has(next)) flushWaiters();
  };

  function flushWaiters() {
    const list = waiters;
    waiters = [];
    for (const r of list) r(status);
  }

  function rawSend(obj) {
    if (ws && ws.readyState === OPEN) {
      ws.send(JSON.stringify(obj));
      return true;
    }
    return false;
  }

  function failPending() {
    const list = [...turns.entries()];
    turns.clear();
    for (const [id, t] of list) {
      t.resolve({
        id,
        ok: false,
        error: { code: ErrorCode.AGENT_FAILED, message: 'Lost connection to Tuin.' },
      });
    }
    if (pairWaiter) {
      const p = pairWaiter;
      pairWaiter = null;
      p.reject(codedError(ErrorCode.NOT_PAIRED, 'Lost connection to Tuin.'));
    }
  }

  function scheduleReconnect() {
    if (!reconnect || closed || timer) return;
    timer = setTimeout(() => {
      timer = null;
      open();
    }, delay);
    delay = Math.min(delay * 2, RECONNECT_MAX_MS);
  }

  async function answerToolCall(frame) {
    const tool = tools.find((t) => t.name === frame.tool);
    const reply = { t: FromPage.TOOL_RESULT, id: frame.id };
    if (!tool || typeof tool.handler !== 'function') {
      Object.assign(reply, { ok: false, error: 'Unknown tool: ' + frame.tool });
    } else {
      try {
        const data = await tool.handler(frame.args);
        Object.assign(reply, { ok: true, data });
      } catch (err) {
        Object.assign(reply, { ok: false, error: err && err.message ? err.message : String(err) });
      }
    }
    rawSend(reply);
  }

  function onFrame(frame) {
    gotFrame = true;
    delay = RECONNECT_FIRST_MS;
    switch (frame.t) {
      case FromBridge.PAIR_REQUIRED:
        setStatus(Status.PAIR_REQUIRED);
        break;
      case FromBridge.UNPAIRED:
        try {
          storage?.removeItem(tokenKey);
        } catch {
          // storage may be unavailable
        }
        setStatus(Status.PAIR_REQUIRED);
        break;
      case FromBridge.PAIRED:
        try {
          storage?.setItem(tokenKey, frame.token);
        } catch {
          // storage may be unavailable
        }
        break;
      case FromBridge.READY:
        setStatus(Status.READY);
        if (pairWaiter) {
          const p = pairWaiter;
          pairWaiter = null;
          p.resolve();
        }
        break;
      case FromBridge.DELTA: {
        const t = turns.get(frame.id);
        if (t && typeof frame.text === 'string') t.text += frame.text; // the bridge sends chunks
        if (t?.onDelta) {
          try {
            t.onDelta(t.text);
          } catch {
            // caller callback failure is the caller's
          }
        }
        break;
      }
      case FromBridge.STEP: {
        const t = turns.get(frame.id);
        if (t?.onStep) {
          try {
            t.onStep({ stepId: frame.stepId, tool: frame.tool, phase: frame.phase, ok: frame.ok });
          } catch {
            // caller callback failure is the caller's
          }
        }
        break;
      }
      case FromBridge.DONE: {
        const t = turns.get(frame.id);
        if (t) {
          turns.delete(frame.id);
          const out = { id: frame.id, ok: !!frame.ok };
          if (frame.text !== undefined) out.text = frame.text;
          if (frame.error !== undefined) out.error = frame.error;
          t.resolve(out);
        }
        break;
      }
      case FromBridge.TOOL_CALL:
        answerToolCall(frame);
        break;
      case FromBridge.ERROR:
        // Retrying cannot help: wait for the page to call connect() again (or reload).
        if (frame.error?.code === ErrorCode.UNSUPPORTED_VERSION) setStatus(Status.INCOMPATIBLE);
        if (pairWaiter) {
          const p = pairWaiter;
          pairWaiter = null;
          const e = frame.error || {};
          p.reject(codedError(e.code || ErrorCode.BAD_CODE, e.message || 'Pairing failed.'));
        }
        break;
      default:
        break;
    }
  }

  function open() {
    if (closed || ws) return;
    gotFrame = false;
    setStatus(Status.CONNECTING);
    let sock;
    try {
      sock = new WebSocketImpl(`ws://127.0.0.1:${port}${WS_PATH}`);
    } catch {
      setStatus(Status.NOT_RUNNING);
      scheduleReconnect();
      return;
    }
    ws = sock;
    sock.onopen = () => {
      if (ws !== sock) return;
      const project = {
        name,
        tools: tools.map(({ name: n, description, inputSchema }) => ({
          name: n,
          description,
          inputSchema,
        })),
      };
      const hello = { t: FromPage.HELLO, v: PROTOCOL_VERSION, project };
      let token = null;
      try {
        token = storage?.getItem(tokenKey) ?? null;
      } catch {
        // storage may be unavailable
      }
      if (token !== null) hello.token = token;
      rawSend(hello);
    };
    sock.onmessage = (ev) => {
      if (ws !== sock) return;
      let frame;
      try {
        frame = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data));
      } catch {
        return;
      }
      if (frame && typeof frame === 'object') onFrame(frame);
    };
    sock.onerror = () => {
      // a close event always follows; the close handler decides the status
    };
    sock.onclose = () => {
      if (ws !== sock) return;
      ws = null;
      failPending();
      if (closed || status === Status.INCOMPATIBLE) return;
      setStatus(gotFrame ? Status.CONNECTING : Status.NOT_RUNNING);
      if (!reconnect) flushWaiters();
      scheduleReconnect();
    };
  }

  const client = {
    get status() {
      return status;
    },
    onStatus(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    connect() {
      if (closed) return Promise.resolve(status);
      if (ws && SETTLED.has(status)) return Promise.resolve(status);
      const p = new Promise((resolve) => waiters.push(resolve));
      if (!ws) {
        if (timer) {
          clearTimeout(timer);
          timer = null;
        }
        open();
      }
      return p;
    },
    pair(code) {
      if (pairWaiter) return Promise.reject(codedError(ErrorCode.BAD_MESSAGE, 'Pairing already in progress.'));
      return new Promise((resolve, reject) => {
        pairWaiter = { resolve, reject };
        if (!rawSend({ t: FromPage.PAIR, code: String(code) })) {
          pairWaiter = null;
          reject(codedError(Status.NOT_RUNNING, 'Tuin is not running.'));
        }
      });
    },
    send(text, { onDelta, onStep } = {}) {
      if (status !== Status.READY || !ws) {
        const p = Promise.reject(codedError(ErrorCode.NOT_PAIRED, 'Not paired with tuin.'));
        p.id = undefined;
        return p;
      }
      const id = crypto.randomUUID();
      const p = new Promise((resolve) => {
        turns.set(id, { resolve, onDelta, onStep, text: '' });
        if (!rawSend({ t: FromPage.CHAT, id, text })) {
          turns.delete(id);
          resolve({
            id,
            ok: false,
            error: { code: ErrorCode.AGENT_FAILED, message: 'Lost connection to Tuin.' },
          });
        }
      });
      p.id = id;
      return p;
    },
    cancel(id) {
      rawSend({ t: FromPage.CANCEL, id });
    },
    newConversation() {
      rawSend({ t: FromPage.NEW_CONVERSATION });
    },
    close() {
      closed = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      const sock = ws;
      ws = null;
      failPending();
      flushWaiters();
      if (sock) {
        try {
          sock.close();
        } catch {
          // already closed
        }
      }
    },
  };
  return client;
}
