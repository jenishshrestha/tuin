import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, statSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildClaudeArgs, writeMcpConfig, parseClaudeLine, classifyFailure, agentEnv, runClaudeTurn,
} from '../src/agents/claude.js';

const here = dirname(fileURLToPath(import.meta.url));
const FAKE = join(here, 'fixtures', 'fake-claude.js');
const SAMPLE = join(here, 'fixtures', 'claude-stream-sample.jsonl');
const after = (args, flag) => args[args.indexOf(flag) + 1];

test('no built-in tools, restricted, strict MCP, dontAsk', () => {
  const a = buildClaudeArgs({ mcpConfigPath: '/m.json' });
  assert.ok(a.includes('--restricted'));
  assert.ok(a.includes('--strict-mcp-config'));
  assert.equal(after(a, '--permission-prompts'), 'none');
  // Pinned so a managed default such as plan mode cannot block the page tools.
  assert.equal(after(a, '--permission-mode'), 'dontAsk');
  assert.equal(after(a, '--tools'), '');
  assert.ok(!a.includes('--add-dir'));
  assert.ok(!a.includes('--resume'));
  for (const x of a) assert.ok(!/Bash|Write|Edit/.test(x), x);
  assert.equal(a[0], '-p');
  assert.equal(after(a, '--mcp-config'), '/m.json');
  assert.equal(after(a, '--allowedTools'), 'mcp__tuin__*');
});

test('resume id is passed; the system prompt replaces the default one', () => {
  const a = buildClaudeArgs({ mcpConfigPath: '/m.json', resumeSessionId: 'abc', systemPrompt: 'be brief' });
  assert.equal(after(a, '--resume'), 'abc');
  assert.equal(after(a, '--system-prompt'), 'be brief');
  assert.ok(!a.includes('--append-system-prompt'));
});

test('writeMcpConfig writes the server url, mode 0600', () => {
  const dir = mkdtempSync(join(tmpdir(), 'lb-mcp-'));
  const file = join(dir, 'sub', 'm.json');
  writeMcpConfig(file, 'http://127.0.0.1:1/mcp/x');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')),
    { mcpServers: { tuin: { type: 'http', url: 'http://127.0.0.1:1/mcp/x' } } });
  assert.equal(statSync(file).mode & 0o777, 0o600);
});

const delta = (d) => JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: d } });

test('text_delta lines become text-delta events', () => {
  assert.deepEqual(parseClaudeLine(delta({ type: 'text_delta', text: 'hi' })), [{ type: 'text-delta', text: 'hi' }]);
});

test('thinking and signature deltas are ignored', () => {
  assert.deepEqual(parseClaudeLine(delta({ type: 'thinking_delta', thinking: 'x' })), []);
  assert.deepEqual(parseClaudeLine(delta({ type: 'signature_delta', signature: 'x' })), []);
});

test('tool_use and tool_result become tool-start and tool-end', () => {
  const start = JSON.stringify({ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'tool_use', id: 'toolu_1', name: 'mcp__tuin__get_notes' } } });
  assert.deepEqual(parseClaudeLine(start), [{ type: 'tool-start', stepId: 'toolu_1', tool: 'get_notes' }]);
  const builtin = JSON.stringify({ type: 'stream_event', event: { type: 'content_block_start', content_block: { type: 'tool_use', id: 't2', name: 'Read' } } });
  assert.deepEqual(parseClaudeLine(builtin), [{ type: 'tool-start', stepId: 't2', tool: 'Read' }]);
  const end = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', is_error: true }] } });
  assert.deepEqual(parseClaudeLine(end), [{ type: 'tool-end', stepId: 'toolu_1', ok: false }]);
  const ok = JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1' }] } });
  assert.deepEqual(parseClaudeLine(ok), [{ type: 'tool-end', stepId: 'toolu_1', ok: true }]);
});

test('result line gives session and result events', () => {
  const line = JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'hi there', session_id: 's1' });
  assert.deepEqual(parseClaudeLine(line), [{ type: 'session', id: 's1' }, { type: 'result', ok: true, text: 'hi there' }]);
});

test('init line gives session; rate_limit_event gives rate-limit', () => {
  assert.deepEqual(parseClaudeLine(JSON.stringify({ type: 'system', subtype: 'init', session_id: 'sid' })), [{ type: 'session', id: 'sid' }]);
  assert.deepEqual(parseClaudeLine(JSON.stringify({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected' } })),
    [{ type: 'rate-limit', status: 'rejected' }]);
});

test('non-JSON and non-object lines give [] without throwing', () => {
  assert.deepEqual(parseClaudeLine('not json'), []);
  assert.deepEqual(parseClaudeLine('null'), []);
  assert.deepEqual(parseClaudeLine(''), []);
});

test('real sample parses; deltas join to the result text', () => {
  const lines = readFileSync(SAMPLE, 'utf8').split('\n').filter(Boolean);
  const events = lines.flatMap((l) => parseClaudeLine(l));
  assert.equal(events.filter((e) => e.type === 'text-delta').map((e) => e.text).join(''), 'hi there');
  assert.equal(events.find((e) => e.type === 'result').text, 'hi there');
});

test('ENOENT classifies as agent-missing', () => {
  const r = classifyFailure({ spawnError: { code: 'ENOENT' } });
  assert.equal(r.code, 'agent-missing');
  assert.match(r.hint, /npm install -g @anthropic-ai\/claude-code/);
});

test('login text classifies as not-signed-in', () => {
  const r = classifyFailure({ exitCode: 1, resultText: 'Not logged in · Please run /login' });
  assert.equal(r.code, 'not-signed-in');
  assert.match(r.hint, /claude/);
  assert.equal(classifyFailure({ exitCode: 1, resultText: '', stderrTail: 'Invalid API key' }).code, 'not-signed-in');
});

test('limit text keeps the agent\'s own message', () => {
  const text = 'Claude usage limit reached. Your limit will reset at 5pm.';
  const r = classifyFailure({ exitCode: 1, resultText: text });
  assert.equal(r.code, 'usage-limit');
  assert.equal(r.message, text);
  assert.equal(classifyFailure({ rateLimited: true, resultText: '' }).code, 'usage-limit');
});

test('other failures use the last stderr line', () => {
  const r = classifyFailure({ exitCode: 2, stderrTail: 'warn\nboom\n' });
  assert.equal(r.code, 'agent-failed');
  assert.equal(r.message, 'boom');
  assert.equal(classifyFailure({ exitCode: 3, stderrTail: '' }).message, 'Claude Code exited with code 3.');
});

test('agentEnv strips API keys, sets tool timeout, extends PATH, does not mutate', () => {
  const input = { PATH: '/a:/b', ANTHROPIC_API_KEY: 'k', ANTHROPIC_AUTH_TOKEN: 't', HOME: '/h' };
  const out = agentEnv(input);
  assert.ok(!('ANTHROPIC_API_KEY' in out));
  assert.ok(!('ANTHROPIC_AUTH_TOKEN' in out));
  assert.equal(out.MCP_TOOL_TIMEOUT, '600000');
  assert.ok(out.PATH.startsWith('/a:/b'));
  assert.equal(out.HOME, '/h');
  assert.equal(input.ANTHROPIC_API_KEY, 'k');
  assert.equal(input.PATH, '/a:/b');
});

test('runClaudeTurn: missing binary resolves with ENOENT', async () => {
  const t = runClaudeTurn({ bin: '/nonexistent/claude-xyz', args: [], cwd: tmpdir(), env: process.env, onEvent() {} });
  const r = await t.done;
  assert.equal(r.spawnError.code, 'ENOENT');
});

test('runClaudeTurn: fake agent streams session, text, result', async () => {
  const events = [];
  const args = buildClaudeArgs({ mcpConfigPath: '/none.json' });
  const t = runClaudeTurn({ bin: FAKE, args, prompt: 'hello', cwd: tmpdir(), env: process.env, onEvent: (e) => events.push(e) });
  const r = await t.done;
  assert.equal(r.exitCode, 0);
  const types = events.map((e) => e.type);
  assert.equal(types[0], 'session');
  assert.ok(types.includes('text-delta'));
  assert.deepEqual(events.at(-1), { type: 'result', ok: true, text: 'echo: hello' });
});

test('runClaudeTurn: cancel stops a slow agent', async () => {
  const args = buildClaudeArgs({ mcpConfigPath: '/none.json' });
  const t = runClaudeTurn({ bin: FAKE, args, prompt: 'scenario:slow', cwd: tmpdir(), env: process.env, onEvent() {} });
  setTimeout(() => t.cancel(), 300);
  const r = await t.done;
  assert.ok((r.exitCode && r.exitCode !== 0) || r.signal, JSON.stringify(r));
});
