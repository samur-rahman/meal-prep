// Service worker: makes the app installable, lets it open offline,
// and shows notifications. Raise VERSION whenever you change the files.
const VERSION = 'v2';
const SHELL_CACHE = `meal-prep-shell-${VERSION}`;
const IMAGE_CACHE = 'meal-prep-images';

const SHELL = [
  './',
  'index.html',
  'styles.css',
  'manifest.json',
  'js/app.js',
  'js/storage.js',
  'js/macros.js',
  'js/budget.js',
  'js/notify.js',
  'js/mealdb.js',
  'js/usda.js',
  'js/parser.js',
  'js/planner.js',
  'js/ui.js',
  'js/lookup.js',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/badge-96.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((k) => k.startsWith('meal-prep-shell-') && k !== SHELL_CACHE)
      .map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // App files: network first so updates show right away, cache when offline.
  if (url.origin === self.location.origin) {
    event.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res.ok) {
          const cache = await caches.open(SHELL_CACHE);
          cache.put(req, res.clone());
        }
        return res;
      } catch {
        const cached = await caches.match(req, { ignoreSearch: true });
        return cached || caches.match('index.html');
      }
    })());
    return;
  }

  // Recipe photos: cache first, they never change.
  if (url.hostname.endsWith('themealdb.com') && url.pathname.includes('/images/')) {
    event.respondWith((async () => {
      const cache = await caches.open(IMAGE_CACHE);
      const hit = await cache.match(req);
      if (hit) return hit;
      try {
        const res = await fetch(req);
        if (res.ok || res.type === 'opaque') cache.put(req, res.clone());
        return res;
      } catch {
        return new Response('', { status: 504 });
      }
    })());
  }
  // Everything else (API calls) goes straight to the network;
  // the app keeps its own copy of API results in IndexedDB.
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of all) {
      if ('focus' in client) {
        client.navigate?.('./#today')?.catch?.(() => {});
        return client.focus();
      }
    }
    return self.clients.openWindow('./#today');
  })());
});
