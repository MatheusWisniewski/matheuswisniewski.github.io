const CACHE_VERSION = 'elec0137-v34';
const NAV_TIMEOUT_MS = 2500;

const PRECACHE_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './icons/apple-touch-icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-512-maskable.png',
  './images/cards/w1-ib-packet.webp',
  './images/cards/w2-clos-3stage.webp',
  './images/cards/w2-mesh-torus.webp',
  './images/cards/w2-hypercube-3d.webp',
  './images/cards/w3-optical-switch.webp',
  './images/cards/w4-ptp-ladder.webp',
  './images/cards/w4-ptp-3tier.webp',
  './images/cards/w5-x86-rings.webp',
  './images/cards/w5-hypervisors.webp',
  './images/cards/w6-vm-ctr-uni.webp',
  './images/cards/w7-lru-cache.webp',
  './js/theme-init.js',
  './js/app.js',
  './js/storage.js',
  './js/units.js',
  './js/ui.js',
  './js/mocks.js',
  './js/pencil-math.js',
  './js/pencil-overlay.js',
  './js/pencil-canvas.js',
  './js/ai-grader.js',
  './js/markdown.js',
  './js/card-tutor.js',
  './js/cloud-sync.js',
  './js/mock-view.js',
  './weeks/index.js',
  './weeks/w1.js',
  './weeks/w2.js',
  './weeks/w3.js',
  './weeks/w4.js',
  './weeks/w5.js',
  './weeks/w6.js',
  './weeks/w7.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) =>
      cache.addAll(PRECACHE_ASSETS.map((url) => new Request(url, { cache: 'reload' })))
    )
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_VERSION)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

function fetchWithTimeout(request, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms);
    fetch(request).then(
      (res) => {
        clearTimeout(timer);
        resolve(res);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/')) return;

  // Navigation requests: network-first with 2.5s lie-fi timeout, fallback to cached index.html
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetchWithTimeout(event.request, NAV_TIMEOUT_MS)
        .then((response) => {
          if (response && response.status === 200 && response.type === 'basic') {
            const clone = response.clone();
            event.waitUntil(
              caches.open(CACHE_VERSION).then((cache) => cache.put('./index.html', clone))
            );
          }
          return response;
        })
        .catch(() =>
          caches
            .match('./index.html', { ignoreSearch: true })
            .then((cached) => cached || caches.match('./', { ignoreSearch: true }))
        )
    );
    return;
  }

  // Static app-shell assets: cache-first / stale-while-revalidate for instant offline & lie-fi loads
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then((cached) => {
      const networkFetch = fetch(event.request)
        .then((response) => {
          if (response && response.status === 200 && response.type === 'basic') {
            const clone = response.clone();
            event.waitUntil(
              caches.open(CACHE_VERSION).then((cache) => cache.put(event.request, clone))
            );
          }
          return response;
        })
        .catch(() => cached);

      if (cached) {
        event.waitUntil(networkFetch);
        return cached;
      }
      return networkFetch;
    })
  );
});

self.addEventListener('message', (event) => {
  if (!event.data) return;
  if (event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }
  if (event.data.type === 'GET_VERSION') {
    caches
      .open(CACHE_VERSION)
      .then((cache) => cache.keys())
      .then((keys) => {
        event.ports[0]?.postMessage({
          version: CACHE_VERSION,
          cachedCount: keys.length,
          expectedCount: PRECACHE_ASSETS.length
        });
      })
      .catch(() => {
        event.ports[0]?.postMessage({
          version: CACHE_VERSION,
          cachedCount: 0,
          expectedCount: PRECACHE_ASSETS.length
        });
      });
  }
});
