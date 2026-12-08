import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_PORT } from '../client/protocol.js';

export const HOST = '127.0.0.1';

// The one place the version lives: package.json, which npm always ships.
export const VERSION = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

export function homeDir(env = process.env) {
  return env.TUIN_HOME || path.join(os.homedir(), '.tuin');
}

export function portFrom(env = process.env) {
  const raw = env.TUIN_PORT;
  if (raw === undefined || raw === '') return DEFAULT_PORT;
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 && n < 65536 ? n : DEFAULT_PORT;
}

export function paths(home) {
  return {
    home,
    registry: path.join(home, 'projects.json'),
    mcpDir: path.join(home, 'mcp'),
    scratchDir: path.join(home, 'scratch'),
  };
}

export function ensureHome(home) {
  const p = paths(home);
  for (const dir of [p.home, p.mcpDir, p.scratchDir]) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  return p;
}
