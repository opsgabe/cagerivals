// Local stand-in for the deployed relay: serves the game and /api/signal from memory. For tests only.
//   node tools/dev-relay.mjs [port]
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { memoryStore } = require('../api/_store.js');
const { handle } = require('../api/signal.js');
const { handle: handleMatch } = require('../api/match.js');

const root = path.resolve(import.meta.dirname, '..');
const port = Number(process.argv[2] ?? 8800);
const store = memoryStore();
const signal = handle(store), match = handleMatch(store);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.fbx': 'application/octet-stream', '.glb': 'application/octet-stream', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav', '.svg': 'image/svg+xml' };
http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  if (url.pathname === '/api/signal') return signal(req, res);
  if (url.pathname === '/api/match') return match(req, res);
  if (url.pathname === '/api/ice') return require('../api/ice.js')(req, res);
  if (url.pathname === '/__blank') { res.setHeader('Content-Type', 'text/html'); return res.end('<!doctype html><title>blank</title>'); }
  let file = path.join(root, decodeURIComponent(url.pathname));
  if (!file.startsWith(root)) { res.statusCode = 403; return res.end(); }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  fs.readFile(file, (err, data) => {
    if (err) { res.statusCode = 404; return res.end('not found'); }
    res.setHeader('Content-Type', types[path.extname(file)] ?? 'application/octet-stream'); res.end(data);
  });
}).listen(port, '127.0.0.1', () => console.log(`relay and game on http://127.0.0.1:${port}`));
