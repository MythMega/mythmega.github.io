const CACHE = 'pokedoku-cache';

// The page reports every file it loaded: that fills the cache and sweeps out the files it no longer loads.
self.addEventListener('message', (event) => {
  const urls = event.data?.cache;
  if (!Array.isArray(urls)) return;
  event.waitUntil(warm(urls));
});

async function warm(urls) {
  const cache = await caches.open(CACHE);
  const origin = new URL(self.registration.scope).origin;
  const wanted = urls.map((url) => new URL(url, self.location.href).href);

  // Only the missing files are fetched: the cached copies are refreshed when the page uses them again.
  await Promise.allSettled(wanted.map(async (href) => {
    if (await cache.match(href)) return;
    const response = await fetch(href, { cache: 'reload' });
    if (response.ok || response.type === 'opaque') await cache.put(href, response);
  }));

  const keep = new Set(wanted);
  const stale = (await cache.keys()).filter((request) => {
    const url = new URL(request.url);
    // Sprites come from another site and have to stay: they are the part that makes the game playable offline.
    return url.origin === origin && !keep.has(url.href);
  });

  await Promise.all(stale.map((request) => cache.delete(request)));
}

function store(request, response) {
  if (!response.ok && response.type !== 'opaque') return;
  const copy = response.clone();
  caches.open(CACHE).then((cache) => cache.put(request, copy)).catch(() => {});
}

// Cached copy right away, fresh copy for the next visit.
function cacheFirst(request) {
  return caches.match(request).then((hit) => {
    // A sprite cached from an <img> is opaque, and a canvas needs the same-site copy with CORS headers.
    if (hit && !(request.mode === 'cors' && hit.type === 'opaque')) {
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
