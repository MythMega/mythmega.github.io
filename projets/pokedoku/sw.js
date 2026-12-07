const VERSION = 'v5';
const CACHE = `pokedoku-${VERSION}`;

// The page reports every file it loaded, so the offline cache follows the project on its own.
self.addEventListener('message', (event) => {
  const urls = event.data?.cache;
  if (!Array.isArray(urls)) return;
  event.waitUntil(warm(urls));
});

async function warm(urls) {
  const cache = await caches.open(CACHE);
  await Promise.allSettled(urls.map((url) => cache.add(new Request(url, { cache: 'reload' }))));
}

function store(request, response) {
  if (!response.ok && response.type !== 'opaque') return;
  const copy = response.clone();
  caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
}

// Cached copy right away, fresh copy for the next visit.
function cacheFirst(request) {
  return caches.match(request).then((hit) => {
    if (hit) {
      fetch(request).then((response) => store(request, response)).catch(() => {});
      return hit;
    }
    return fetch(request).then((response) => {
      store(request, response);
      return response;
    });
  });
}

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys
        .filter((key) => key.startsWith('pokedoku-') && key !== CACHE)
        .map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  // A page load goes to the network first so a new build shows up, the cache keeps it offline.
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match(request)
        .then((hit) => hit || caches.match('./index.html'))
        .then((hit) => hit || Response.error()))
    );
    return;
  }

  event.respondWith(cacheFirst(request));
});
