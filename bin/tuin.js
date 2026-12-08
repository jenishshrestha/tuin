#!/usr/bin/env node
import { execFile } from 'node:child_process';
import readline from 'node:readline';
import { VERSION, homeDir, portFrom, ensureHome, paths } from '../src/config.js';
import { Registry } from '../src/registry.js';
import { agentEnv } from '../src/agents/claude.js';
import { checkForUpdate } from '../src/update-check.js';

if (Number(process.versions.node.split('.')[0]) < 18) {
  console.error('tuin needs Node 18 or newer.');
  process.exit(1);
}

const USAGE = `tuin ${VERSION}

Usage:
  tuin [start] [--port N]      Run the bridge in this terminal
  tuin list                    List paired projects
  tuin unpair <projectId>      Make a project pair again
  tuin --version               Print the version
  tuin help                    Show this text`;

const fail = (message) => {
  console.error(message);
  process.exit(1);
};

function claudeVersion(env) {
  return new Promise((resolve) => {
    execFile('claude', ['--version'], { env, timeout: 5000 }, (err, stdout) => resolve(err ? null : String(stdout).trim()));
  });
}

async function start(rest) {
  const { startBridge } = await import('../src/server.js');
  const home = homeDir();
  ensureHome(home);
  let port = portFrom();
  const i = rest.indexOf('--port');
  if (i >= 0) {
    const n = Number(rest[i + 1]);
    if (!Number.isInteger(n) || n < 0 || n > 65535) fail('--port needs a number from 0 to 65535.');
    port = n;
  }

  // Lines logged while starting wait until the header and agent line are out.
  let started = false;
  const early = [];
  const log = (line) => (started ? console.log(line) : early.push(line));

  let bridge;
  try {
    bridge = await startBridge({ port, home, log, version: VERSION });
  } catch (err) {
    if (err.code === 'EADDRINUSE') fail(`Port ${port} is in use. Is tuin already running? Use --port to pick another.`);
    throw err;
  }
  console.log(`Tuin ${VERSION}: send the question across, pull the answer back. Listening on http://127.0.0.1:${bridge.port}`);
  const v = await claudeVersion(agentEnv(process.env));
  console.log(v ? `Agent: Claude Code ${v}` : 'Agent: Claude Code not found — install with npm install -g @anthropic-ai/claude-code');
  started = true;
  console.log('Pages that ask to pair show here, each with its own code. Press Enter to list every pending code.');
  for (const line of early) console.log(line);

  // Not awaited: the bridge is already serving, and a slow or offline lookup just prints nothing.
  checkForUpdate({ current: VERSION, home }).then((latest) => {
    if (latest) console.log(`Tuin ${latest} is available (you have ${VERSION}): npm i -g tuin-cli@latest`);
  });

  // Enter lists every waiting page's code, even when requests were held back.
  const rl = readline.createInterface({ input: process.stdin });
  rl.on('line', () => {
    bridge.renewCodes();
    const pending = bridge.pendingRequests();
    if (pending.length === 0) {
      console.log('No page is waiting for a code.');
      return;
    }
    // Newest first: the page the user just opened is usually the last to ask.
    for (const p of [...pending].reverse()) {
      const minutes = Math.max(1, Math.ceil((p.expiresAt - Date.now()) / 60000));
      console.log(`${p.code}  "${p.name}"  ${p.origin}  (expires in ${minutes} min)`);
    }
  });

  process.on('SIGINT', async () => {
    rl.close();
    await bridge.close();
    process.exit(0);
  });
}

function registry() {
  return new Registry(paths(homeDir()).registry);
}

function list() {
  const projects = registry().list();
  if (projects.length === 0) {
    console.log('No paired projects.');
    return;
  }
  for (const pr of projects) console.log(`${pr.id}  ${pr.name}  ${pr.origin}  ${useOf(pr)}${pr.expired ? ', expired' : ''}`);
}

const day = (iso) => String(iso).slice(0, 10);

function useOf(pr) {
  if (pr.lastUsedAt) return `last used ${day(pr.lastUsedAt)}`;
  if (pr.activeSince && pr.activeSince === pr.pairedAt) return `not used since paired ${day(pr.pairedAt)}`;
  if (pr.activeSince) return `not used since the upgrade on ${day(pr.activeSince)}`;
  return 'not used since the upgrade';
}

function unpair(id) {
  if (!id) fail(USAGE);
  if (!registry().remove(id)) fail(`No project ${id}.`);
  console.log(`Unpaired ${id}.`);
}

const [command = 'start', ...rest] = process.argv.slice(2);
switch (command) {
  case 'start':
    await start(rest);
    break;
  case '--port':
    await start([command, ...rest]);
    break;
  case 'list':
    list();
    break;
  case 'unpair':
    unpair(rest[0]);
    break;
  case '--version':
  case '-v':
  case 'version':
    console.log(VERSION);
    break;
  default:
    console.log(USAGE);
    if (command !== 'help') process.exitCode = 1;
}
