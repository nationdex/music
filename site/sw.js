// Adi Music service worker: makes the app shell work offline.
// Audio never passes through here: local tracks are Blob URLs from IndexedDB, and
// the /up/* proxies and YouTube are network-only. Same-origin GETs only.
//
// The server renders this file through SSI (server/static.js): CACHE embeds asset_v, a hash of
// the whole site tree ('dev' with ADI_DEV=1). Every deploy changes the worker bytes and the cache
// name, so the browser installs a fresh worker, re-precaches SHELL, and activate() deletes old
// caches. Code and fragments are also fetched network-first. Keep SHELL in step with the files in
// site/assets/js that the app imports.

const CACHE = 'adi-shell-<!--#echo var="asset_v" -->';

const SHELL = [
  '/',
  '/app.html',
  '/manifest.webmanifest',
  '/favicon.ico',
  '/assets/css/app.css',
  '/assets/css/motion.css',
  '/assets/css/landing.css',
  '/assets/css/utilities.css',
  '/assets/js/app.js',
  '/assets/js/shell.js',
  '/assets/js/library-views.js',
  '/assets/js/player-views.js',
  '/assets/js/landing.js',
  '/assets/js/config.js',
  '/assets/js/equalizer.js',
  '/assets/js/db.js',
  '/assets/js/discovery.js',
  '/assets/js/lyrics.js',
  '/assets/js/palette.js',
  '/assets/js/presence.js',
  '/assets/js/pwa.js',
  '/assets/js/router.js',
  '/assets/js/sources.js',
  '/assets/js/state.js',
  '/assets/js/tagreader.js',
  '/assets/js/theme.js',
  '/assets/js/util.js',
  '/assets/js/zip.js',
  '/components/collection',
  '/components/discovery',
  '/components/home',
  '/components/player',
  '/components/settings',
  '/components/tracks',
  '/fonts/MPLUSRounded1c-Bold.woff2',
  '/fonts/MPLUSRounded1c-Medium.woff2',
  '/fonts/MPLUSRounded1c-Regular.woff2',
  '/images/icon-192.png',
  '/images/icon-512.png',
  '/images/logo-64.png',
  '/privacy'
];

const PLAYER_ROUTE = /^\/(library(\/.*)?|discovery|settings|player)\/?$/;
const IMMUTABLE = /^\/(fonts|images|assets\/vendor)\//;
const NETWORK_TIMEOUT_MS = 4000;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('adi-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || req.headers.has('range')) return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/up/')) return;

  if (req.mode === 'navigate') {
    const key = PLAYER_ROUTE.test(url.pathname) ? '/app.html' : url.pathname === '/' || url.pathname === '/index.html' ? '/' : null;
    if (key) event.respondWith(networkFirst(req, key));
    return;
  }
  // Pages request /assets/x.css?v=<hash>; the cache is keyed without the version so the precached copy matches.
  const clean = new URL(url);
  clean.searchParams.delete('v');
  const key = clean.href;
  event.respondWith(IMMUTABLE.test(url.pathname) ? cacheFirst(req, key) : networkFirst(req, key));
});

async function networkFirst(req, key) {
  const cache = await caches.open(CACHE);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), NETWORK_TIMEOUT_MS);
  try {
    const res = await fetch(req, { signal: ctrl.signal });
    if (res.ok) cache.put(key, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(key);
    if (hit) return hit;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function cacheFirst(req, key = req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(key);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok) cache.put(key, res.clone());
  return res;
}
