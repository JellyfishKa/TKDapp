#!/usr/bin/env node
// Zero-dependency local web server for TKDapp (PC / Mac / Linux).
// Serves dist/web/ under http://localhost:4173/app/ with the exact COOP/COEP/CSP headers required by web SQLite,
// and proxies /api/ requests to any federation server (so you can run TKDapp locally on PC even if the federation
// has not hosted /app/ on its website yet).
//
// Usage:
//   node scripts/start-local-web.mjs https://your-federation.ru [port]

import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { exec } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_DIR = path.resolve(__dirname, '..');
const ROOT = fs.existsSync(path.join(APP_DIR, 'dist', 'web', 'index.html'))
  ? path.join(APP_DIR, 'dist', 'web')
  : fs.existsSync(path.join(APP_DIR, 'index.html'))
    ? APP_DIR
    : null;

if (!ROOT) {
  console.error('Не найдена собранная веб-версия (dist/web/index.html).');
  console.error('Скачайте TKDapp-1.0.1-web.zip с GitHub Releases и распакуйте в папку dist/web/ (или выполните: npm run web:export).');
  process.exit(1);
}

const rawTarget = (process.argv[2] || process.env.TKD_SERVER || '').trim();
if (!rawTarget) {
  console.error('Укажите адрес сайта вашей федерации, например:');
  console.error('  node scripts/start-local-web.mjs https://itftkdrm.ru');
  process.exit(1);
}

const normalizedTarget = /^https?:\/\//i.test(rawTarget) ? rawTarget : `https://${rawTarget}`;
const target = new URL(normalizedTarget);
const PORT = Number(process.argv[3] || process.env.PORT || 4173);
const BASE = '/app';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.css': 'text/css',
  '.map': 'application/json',
  '.webmanifest': 'application/manifest+json',
};

const HEADERS = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
  'Content-Security-Policy': "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; font-src 'self' data:; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
};

function proxy(req, res) {
  const client = target.protocol === 'https:' ? https : http;
  const upstream = client.request(
    {
      hostname: target.hostname,
      port: target.port || (target.protocol === 'https:' ? 443 : 80),
      method: req.method,
      path: req.url,
      headers: {
        ...req.headers,
        host: target.host,
        origin: target.origin,
      },
    },
    answer => {
      res.writeHead(answer.statusCode || 502, answer.headers);
      answer.pipe(res);
    },
  );
  upstream.on('error', error => {
    res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(`Не удалось связаться с ${target.origin}: ${error.message}`);
  });
  req.pipe(upstream);
}

const server = http.createServer((req, res) => {
  let url;
  try { url = new URL(req.url, `http://${req.headers.host || 'localhost'}`); }
  catch { res.writeHead(400); return res.end('Bad request'); }

  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/uploads/')) return proxy(req, res);
  if (url.pathname === '/' || url.pathname === BASE) {
    res.writeHead(301, { Location: `${BASE}/${url.search}` });
    return res.end();
  }
  if (!url.pathname.startsWith(`${BASE}/`)) {
    res.writeHead(404);
    return res.end('Not found');
  }

  let relative;
  try { relative = decodeURIComponent(url.pathname.slice(BASE.length + 1)) || 'index.html'; }
  catch { res.writeHead(400); return res.end('Bad request'); }

  let file = path.resolve(ROOT, relative);
  if (!file.startsWith(ROOT + path.sep)) {
    res.writeHead(404);
    return res.end('Not found');
  }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) file = path.join(ROOT, 'index.html');

  const hashed = /^(_expo|assets)\//.test(relative);
  res.writeHead(200, {
    ...HEADERS,
    'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
    'Cache-Control': hashed ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  fs.createReadStream(file).pipe(res);
});

server.listen(PORT, '127.0.0.1', () => {
  const localUrl = `http://localhost:${PORT}${BASE}/`;
  console.log('');
  console.log(`✅ TKDapp запущен локально: ${localUrl}`);
  console.log(`🔗 Подключён к федерации:   ${target.origin}`);
  console.log('   Не закрывайте это окно, пока работаете в приложении.');
  console.log('');
  const opener = process.platform === 'win32'
    ? `start "" "${localUrl}"`
    : process.platform === 'darwin'
      ? `open "${localUrl}"`
      : `xdg-open "${localUrl}"`;
  exec(opener, () => {});
});
