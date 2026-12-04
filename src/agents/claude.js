// Claude Code adapter: arguments, spawn, stream-json parsing, failure classification.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdirSync, writeFileSync, chmodSync, existsSync } from 'node:fs';
import { dirname, delimiter, join } from 'node:path';
import { homedir } from 'node:os';
import { ErrorCode, MCP_SERVER_NAME } from '../../client/protocol.js';

const TOOL_PREFIX = `mcp__${MCP_SERVER_NAME}__`;
const STDERR_MAX = 4000;
const LOGIN_RE = /please run\s*\/login|not logged in|invalid api key/i;
const LIMIT_RE = /usage limit|limit reached|rate limit/i;

// No built-in tools at all: the agent can only call the page's own tools through MCP.
// The prompt is never in argv (a text starting with "--" would be parsed as an option):
// runClaudeTurn writes it to the agent's stdin.
export function buildClaudeArgs({ mcpConfigPath, resumeSessionId, systemPrompt }) {
  const args = [
    '-p',
    '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
    '--mcp-config', mcpConfigPath, '--strict-mcp-config', '--restricted',
    '--permission-prompts', 'none',
    // Pinned so a managed default (e.g. an organisation's "plan") cannot block page tools;
    // dontAsk runs only the allowed tools below and refuses everything else.
    '--permission-mode', 'dontAsk',
    '--allowedTools', `${TOOL_PREFIX}*`,
    '--tools', '',
  ];
  // Replaces Claude Code's default system prompt with Tuin's own.
  if (systemPrompt) args.push('--system-prompt', systemPrompt);
  if (resumeSessionId) args.push('--resume', resumeSessionId);
  return args;
}

export function writeMcpConfig(file, url) {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const body = { mcpServers: { [MCP_SERVER_NAME]: { type: 'http', url } } };
  writeFileSync(file, JSON.stringify(body), { mode: 0o600 });
  chmodSync(file, 0o600);
}

const bareTool = (name) => (String(name).startsWith(TOOL_PREFIX) ? String(name).slice(TOOL_PREFIX.length) : String(name));

export function parseClaudeLine(line) {
  let evt;
  try { evt = JSON.parse(line); } catch { return []; }
  if (!evt || typeof evt !== 'object') return [];
  const events = [];
  if (typeof evt.session_id === 'string' && evt.session_id) events.push({ type: 'session', id: evt.session_id });

  if (evt.type === 'stream_event' && evt.event) {
    const e = evt.event;
    if (e.type === 'content_block_delta' && e.delta?.type === 'text_delta' && typeof e.delta.text === 'string') {
      events.push({ type: 'text-delta', text: e.delta.text });
    } else if (e.type === 'content_block_start' && e.content_block?.type === 'tool_use') {
      events.push({ type: 'tool-start', stepId: e.content_block.id, tool: bareTool(e.content_block.name) });
    }
  } else if (evt.type === 'user' && Array.isArray(evt.message?.content)) {
    for (const item of evt.message.content) {
      if (item?.type === 'tool_result') events.push({ type: 'tool-end', stepId: item.tool_use_id, ok: !item.is_error });
    }
  } else if (evt.type === 'rate_limit_event') {
    events.push({ type: 'rate-limit', status: evt.rate_limit_info?.status });
  } else if (evt.type === 'result') {
    events.push({ type: 'result', ok: !evt.is_error, text: typeof evt.result === 'string' ? evt.result : '' });
  }
  return events;
}

export function classifyFailure({ spawnError, exitCode, resultText, stderrTail, rateLimited } = {}) {
  if (spawnError && spawnError.code === 'ENOENT') {
    return {
      code: ErrorCode.AGENT_MISSING,
      message: 'Claude Code is not installed or not on PATH.',
      hint: 'Install it: npm install -g @anthropic-ai/claude-code, then run claude once to sign in.',
    };
  }
  const text = resultText || '';
  const tail = stderrTail || '';
  if (LOGIN_RE.test(text) || LOGIN_RE.test(tail)) {
    return {
      code: ErrorCode.NOT_SIGNED_IN,
      message: 'Claude Code is not signed in.',
      hint: 'Open a terminal, run claude, and sign in once.',
    };
  }
  if (rateLimited || LIMIT_RE.test(text)) {
    return { code: ErrorCode.USAGE_LIMIT, message: text || 'Usage limit reached.', hint: undefined };
  }
  const lastLine = tail.split('\n').map((l) => l.trim()).filter(Boolean).pop();
  return {
    code: ErrorCode.AGENT_FAILED,
    message: lastLine || `Claude Code exited with code ${exitCode}.`,
    hint: undefined,
  };
}

// New env for the agent: no Anthropic keys (it uses the user's own sign-in), installer dirs on PATH.
export function agentEnv(env = process.env) {
  const out = { ...env };
  delete out.ANTHROPIC_API_KEY;
  delete out.ANTHROPIC_AUTH_TOKEN;
  out.MCP_TOOL_TIMEOUT = '600000';
  const parts = (env.PATH || '').split(delimiter).filter(Boolean);
  const extras = [
    join(homedir(), '.local', 'bin'), join(homedir(), '.claude', 'local'),
    dirname(process.execPath), '/opt/homebrew/bin', '/usr/local/bin',
  ];
  for (const dir of extras) {
    if (!parts.includes(dir) && existsSync(dir)) parts.push(dir);
  }
  out.PATH = parts.join(delimiter);
  return out;
}

export function runClaudeTurn({ bin = 'claude', args, prompt = '', cwd, env, onEvent }) {
  let child;
  let killTimer;
  let settled = false;
  let stderrTail = '';
  let resolveDone;
  const done = new Promise((r) => { resolveDone = r; });
  const finish = (value) => {
    if (settled) return;
    settled = true;
    clearTimeout(killTimer);
    resolveDone({ exitCode: null, signal: null, spawnError: null, stderrTail, ...value });
  };

  try {
    child = spawn(bin, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] });
  } catch (spawnError) {
    finish({ spawnError });
    return { cancel() {}, done };
  }
  child.on('error', (spawnError) => finish({ spawnError }));
  // EPIPE if the agent exits (or never starts) before reading: the outcome comes from 'close'/'error'.
  child.stdin.on('error', () => {});
  child.stdin.end(prompt);
  child.stderr.on('data', (chunk) => { stderrTail = (stderrTail + chunk).slice(-STDERR_MAX); });
  const rl = createInterface({ input: child.stdout });
  let rlClosed = false;
  rl.on('close', () => { rlClosed = true; });
  rl.on('line', (line) => {
    for (const ev of parseClaudeLine(line)) onEvent?.(ev);
  });
  // Wait for stdout to drain so every line is delivered before done resolves.
  child.on('close', (exitCode, signal) => {
    if (rlClosed) finish({ exitCode, signal });
    else rl.once('close', () => finish({ exitCode, signal }));
  });

  return {
    cancel() {
      if (settled || child.exitCode !== null || child.signalCode !== null) return;
      child.kill('SIGTERM');
      killTimer = setTimeout(() => {
        if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      }, 3000);
      killTimer.unref?.();
    },
    done,
  };
}
