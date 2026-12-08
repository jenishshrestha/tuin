// Static server for the two demo pages. Two ports give two origins, so the bridge sees two projects.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ALLOWED = [path.join(ROOT, 'client') + path.sep, path.join(ROOT, 'demo') + path.sep];
const TYPES = { '.js': 'text/javascript', '.html': 'text/html; charset=utf-8', '.css': 'text/css' };

export function resolveServed(urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const file = path.resolve(ROOT, '.' + decoded);
  if (!ALLOWED.some((dir) => file.startsWith(dir))) return null;
  if (!Object.hasOwn(TYPES, path.extname(file))) return null;
  return file;
}

function handler(req, res) {
  const notFound = () => res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
  if (req.method !== 'GET' && req.method !== 'HEAD') return notFound();
  const file = resolveServed(new URL(req.url, 'http://localhost').pathname);
  if (!file) return notFound();
  fs.readFile(file, (err, body) => {
    if (err) return notFound();
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] }).end(req.method === 'HEAD' ? undefined : body);
  });
}

function listen(port) {
  const server = http.createServer(handler);
  server.on('error', (err) => {
    console.error(err.code === 'EADDRINUSE' ? `Port ${port} is in use. Set DEMO_PORT_A or DEMO_PORT_B.` : err.message);
    process.exit(1);
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

const portA = Number(process.env.DEMO_PORT_A) || 5181;
const portB = Number(process.env.DEMO_PORT_B) || 5182;
await listen(portA);
await listen(portB);
console.log(`Notes demo: http://localhost:${portA}/demo/notes.html`);
console.log(`Tasks demo: http://localhost:${portB}/demo/tasks.html`);
