#!/usr/bin/env node
// Fake Claude Code for tests: prints the same stream-json lines the real CLI prints.
import { readFileSync, appendFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';

// Parses argv the way the real CLI does: -p is a boolean flag, the prompt is a positional
// argument or else stdin, and any other text starting with "-" is an option (unknown here).
const VALUE_FLAGS = new Set([
  '--output-format', '--mcp-config', '--permission-prompts', '--permission-mode', '--allowedTools', '--tools',
  '--system-prompt', '--resume',
]);
const BOOL_FLAGS = new Set(['-p', '--verbose', '--include-partial-messages', '--strict-mcp-config', '--restricted']);
const argv = process.argv.slice(2);
const opts = {};
const positional = [];
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (VALUE_FLAGS.has(a)) opts[a] = argv[++i];
  else if (BOOL_FLAGS.has(a)) opts[a] = true;
  else if (a.startsWith('-')) {
    process.stderr.write(`error: unknown option '${a}'\n`);
    process.exit(1);
  } else positional.push(a);
}
const mcpFile = opts['--mcp-config'];
const resume = opts['--resume'];

async function readPrompt() {
  if (positional.length) return positional.join(' ');
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
const sid = resume || randomUUID();
const delta = (text) => out({
  type: 'stream_event', session_id: sid,
  event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } },
});
const result = (text, isError = false) => out({
  type: 'result', subtype: isError ? 'error' : 'success', is_error: isError, result: text, session_id: sid,
});
const twoDeltas = (text) => {
  const mid = Math.ceil(text.length / 2);
  delta(text.slice(0, mid));
  delta(text.slice(mid));
};

async function rpc(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

async function handshake() {
  const url = JSON.parse(readFileSync(mcpFile, 'utf8')).mcpServers.tuin.url;
  await rpc(url, {
    jsonrpc: '2.0', id: 1, method: 'initialize',
    params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'fake-claude', version: '0' } },
  });
  await rpc(url, { jsonrpc: '2.0', method: 'notifications/initialized' });
  return url;
}

async function main() {
  const prompt = await readPrompt();
  if (process.env.FAKE_CLAUDE_LOG) {
    appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({
      argv, prompt, cwd: process.cwd(), hasApiKey: 'ANTHROPIC_API_KEY' in process.env,
    }) + '\n');
  }
  out({ type: 'system', subtype: 'init', session_id: sid });

  if (prompt.startsWith('scenario:tool ')) {
    const rest = prompt.slice('scenario:tool '.length).trim();
    const sp = rest.indexOf(' ');
    const name = sp < 0 ? rest : rest.slice(0, sp);
    const args = sp < 0 ? {} : JSON.parse(rest.slice(sp + 1));
    const url = await handshake();
    out({
      type: 'stream_event', session_id: sid,
      event: { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_1', name: `mcp__tuin__${name}` } },
    });
    const r = await rpc(url, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } });
    const res = r?.result ?? {};
    out({ type: 'user', session_id: sid, message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', is_error: !!res.isError }] } });
    const text = res.content?.[0]?.text ?? JSON.stringify(r?.error ?? '');
    delta(text);
    result(text);
    return 0;
  }

  // `resumed?` reports whether Tuin asked to resume an earlier conversation.
  if (prompt === 'resumed?') {
    delta(`echo: ${prompt}`);
    result(`resumed: ${resume !== undefined}`);
    return 0;
  }

  // `wait:<ms>` answers after that many milliseconds.
  const wait = /^wait:(\d+)/.exec(prompt);
  if (wait) {
    delta(`echo: ${prompt}`);
    await new Promise((r) => setTimeout(r, Number(wait[1])));
    result(`echo: ${prompt}`);
    return 0;
  }

  if (prompt === 'scenario:slow') {
    delta('working');
    process.on('SIGTERM', () => process.exit(143));
    await new Promise((r) => setTimeout(r, 30000));
    return 0;
  }

  if (prompt === 'scenario:delay') {
    delta('working');
    await new Promise((r) => setTimeout(r, 300));
    result('working');
    return 0;
  }

  if (prompt === 'scenario:not-signed-in') {
    result('Not logged in · Please run /login', true);
    return 1;
  }

  if (prompt === 'scenario:limit') {
    out({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected' }, session_id: sid });
    result('Claude usage limit reached. Your limit will reset at 5pm.', true);
    return 1;
  }

  if (prompt === 'scenario:crash') {
    process.stderr.write('boom\n');
    return 2;
  }

  const reply = `${resume ? `resumed:${resume} ` : ''}echo: ${prompt}`;
  twoDeltas(reply);
  result(reply);
  return 0;
}

main().then((code) => process.exit(code), (err) => {
  process.stderr.write(`${err?.stack || err}\n`);
  process.exit(1);
});
