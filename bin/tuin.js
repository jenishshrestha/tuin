#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { VERSION, homeDir, portFrom, ensureHome, paths } from '../src/config.js';
import { Registry } from '../src/registry.js';
import { agentEnv } from '../src/agents/claude.js';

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

  // Lines logged while starting wait until the header and agent line are out, so the code prints last.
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
  for (const line of early) console.log(line);

  process.on('SIGINT', async () => {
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
  for (const pr of projects) console.log(`${pr.id}  ${pr.name}  ${pr.origin}`);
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
