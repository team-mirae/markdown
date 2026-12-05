/// <reference lib="webworker" />

/**
 * Offline support. Caches the app shell (index.html plus hashed assets) at install time so the
 * editor keeps working without a connection. It only ever handles same-origin GET requests;
 * documents themselves live in localStorage and never pass through here.
 */

// Injected by scripts/build.mts.
declare const VERSION: string;
declare const ASSETS: string[];

const sw = self as unknown as ServiceWorkerGlobalScope;
const CACHE = `markdown-${VERSION}`;

sw.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(['/', ...ASSETS]))
      .then(() => sw.skipWaiting()),
  );
});

sw.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('markdown-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => sw.clients.claim()),
  );
});

sw.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== sw.location.origin) return;
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(() => caches.match('/', { cacheName: CACHE }).then((hit) => hit ?? Response.error())),
    );
    return;
  }
  event.respondWith(caches.match(req, { cacheName: CACHE }).then((hit) => hit ?? fetch(req)));
});
