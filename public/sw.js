/*
 * TKDapp web: app-shell service worker, so the installed app opens without internet (the data itself is in the
 * app's own database). Served from /app/sw.js; its scope is /app/ only, so /api/ requests are never touched.
 * - index.html (navigations), manifest.json: network first, the cached copy when offline;
 * - hashed files (_expo/, assets/): cache first (their names change with every build);
 * - other files of the app (icons): cache first, then network.
 * The list of files and the version are written by scripts/web-precache.js after `expo export`.
 */
const BUILD = { version: 'dev', files: [] }; // replaced by scripts/web-precache.js
const CACHE = `tkdapp-shell-${BUILD.version}`;
const SCOPE = new URL(self.registration.scope);
const SHELL = SCOPE.href; // https://<домен>/app/ = index.html

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE)
    .then(cache => cache.addAll([SHELL, ...BUILD.files.map(file => new URL(file, SCOPE).href)]))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(key => key.startsWith('tkdapp-shell-') && key !== CACHE).map(key => caches.delete(key))))
    .then(() => self.clients.claim()));
});

async function networkFirst(request, cacheKey) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(cacheKey, response.clone());
    return response;
  } catch (error) {
    const cached = await cache.match(cacheKey, { ignoreSearch: true });
    if (cached) return cached;
    throw error;
  }
}

async function cacheFirst(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request, { ignoreSearch: true });
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  // Only this app's own files: never the API, never another site.
  if (url.origin !== SCOPE.origin || !url.pathname.startsWith(SCOPE.pathname) || url.pathname.startsWith('/api/')) return;
  const path = url.pathname.slice(SCOPE.pathname.length);
  if (request.mode === 'navigate' || path === '' || path === 'index.html') { event.respondWith(networkFirst(request, SHELL)); return; }
  if (path === 'manifest.json' || path === 'sw.js') { event.respondWith(networkFirst(request, request.url)); return; }
  event.respondWith(cacheFirst(request));
});
