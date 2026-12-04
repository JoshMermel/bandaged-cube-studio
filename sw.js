// Network-first Service Worker with full offline cache fallback.
// Online users always receive fresh deploys immediately; offline users
// get the full static app (including ES modules and the Web Worker).

const CACHE_PREFIX = 'bandaged-cube-studio-';
const CACHE_NAME = `${CACHE_PREFIX}v37`;
const NETWORK_TIMEOUT_MS = 3500;

const PRECACHE_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './favicon.svg',
  './icon-192.png',
  './icon-512.png',
  './key.svg',
  './src/alg-finder.js',
  './src/app.js',
  './src/cube.js',
  './src/cube3d.js',
  './src/cubie.js',
  './src/guide.js',
  './src/net-ui.js',
  './src/solver.js',
  './src/symmetry.js',
  './src/worker.js',
  './src/4x4/cube4.js',
  './src/4x4/cube3d4.js',
  './src/4x4/cubie4.js',
  './src/4x4/guide4.js',
  './src/4x4/net-ui4.js',
  './src/4x4/solver4.js',
  './src/4x4/symmetry4.js',
  './src/5x5/cube5.js',
  './src/5x5/cube3d5.js',
  './src/5x5/cubie5.js',
  './src/5x5/guide5.js',
  './src/5x5/net-ui5.js',
  './src/5x5/solver5.js',
  './src/5x5/symmetry5.js',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_ASSETS)),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    (async () => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), NETWORK_TIMEOUT_MS);
      try {
        const response = await fetch(request, { signal: controller.signal });
        if (response && response.ok && response.type === 'basic') {
          const copy = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
        }
        return response;
      } catch {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(request);
        if (cached) return cached;
        return request.mode === 'navigate'
          ? (await cache.match('./index.html')) || Response.error()
          : Response.error();
      } finally {
        clearTimeout(timer);
      }
    })(),
  );
});
