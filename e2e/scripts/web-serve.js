// Serves the web build (dist/web, made by `npm run web:export`) like production: under /app/ with the headers of
// docs/web-deploy.md, and /api/ proxied to the local e2e backend, so the app and the API share one origin.
// Usage: node e2e/scripts/web-serve.js [port]   (default 4173: the e2e backend's FRONTEND_URL, so CORS lets it in)
// Listens on 127.0.0.1 only; open http://localhost:<port>/app/ (localhost is a secure context for the browser).
'use strict';
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { APP_DIR, BACKEND_URL } = require('./lib');

const PORT = Number(process.argv[2] || 4173);
const ROOT = path.join(APP_DIR, 'dist', 'web');
const BASE = '/app';
const backend = new URL(BACKEND_URL);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.wasm': 'application/wasm',
  '.png': 'image/png', '.ico': 'image/x-icon', '.css': 'text/css', '.map': 'application/json', '.webmanifest': 'application/manifest+json' };
// Same values as the nginx snippet in docs/web-deploy.md.
const HEADERS = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
};

function proxy(req, res) {
  const upstream = http.request({ host: backend.hostname, port: backend.port, method: req.method, path: req.url, headers: { ...req.headers, host: backend.host } }, answer => {
    res.writeHead(answer.statusCode || 502, answer.headers);
    answer.pipe(res);
  });
  upstream.on('error', error => { res.writeHead(502); res.end(String(error)); });
  req.pipe(upstream);
}

http.createServer((req, res) => {
  let url;
  try { url = new URL(req.url, `http://${req.headers.host || 'localhost'}`); } catch { res.writeHead(400); return res.end('Bad request'); }
  if (url.pathname.startsWith('/api/')) return proxy(req, res);
  if (url.pathname === '/' || url.pathname === BASE) { res.writeHead(301, { Location: `${BASE}/${url.search}` }); return res.end(); }
  if (!url.pathname.startsWith(`${BASE}/`)) { res.writeHead(404); return res.end('Not found'); }
  let relative;
  try { relative = decodeURIComponent(url.pathname.slice(BASE.length + 1)) || 'index.html'; } catch { res.writeHead(400); return res.end('Bad request'); }
  let file = path.resolve(ROOT, relative);
  if (!file.startsWith(ROOT + path.sep)) { res.writeHead(404); return res.end('Not found'); }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(ROOT, 'index.html');
  // Same cache rule as the nginx map: hashed files forever, everything else (index.html, sw.js, manifest) always fresh.
  const hashed = /^(_expo|assets)\//.test(relative);
  res.writeHead(200, { ...HEADERS, 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache' });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, '127.0.0.1', () => console.log(`web app: http://localhost:${PORT}${BASE}/  (api -> ${BACKEND_URL})`));
