const CACHE_NAME = 'mixed-pallets-v4';
const CORE_ASSETS = [
  './',
  './index.html',
  './styles.css?v=4',
  './app.js?v=4',
  './data.js?v=4',
  './sync.js?v=4',
  './manifest.json?v=4',
  './icons/icon.svg?v=4',
  './icons/icon-192.png?v=4',
  './icons/icon-512.png?v=4',
  './icons/icon-maskable-512.png?v=4',
  './icons/apple-touch-icon.png?v=4',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

// Network-first for same-origin app assets so updates publish immediately,
// falling back cleanly to cache when offline.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      })
      .catch(() => caches.match(req).then((cached) => cached || caches.match('./index.html')))
  );
});
