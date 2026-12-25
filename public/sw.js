const CACHE_NAME = 'inattend-shell-v8';
const STATIC_ASSETS = ['/manifest.webmanifest', '/favicon.svg', '/favicon.ico', '/icon.svg', '/pwa-192x192.png', '/pwa-512x512.png', '/pwa-maskable-512x512.png', '/apple-touch-icon.png'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS).catch(() => {})).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('inattend-') && k !== CACHE_NAME).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  // Never intercept document navigations so reverse-proxy auth redirects,
  // session checks, and fresh HTML deployments always pass through natively.
  if (request.mode === 'navigate') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Bypass API, dev-server modules, and platform internal endpoints completely.
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/@') ||
    url.pathname.startsWith('/src/') ||
    url.pathname.startsWith('/node_modules/') ||
    url.pathname.startsWith('/_aistudio') ||
    url.pathname.startsWith('/__') ||
    url.pathname === '/sw.js'
  ) {
    return;
  }

  const isStaticAsset =
    url.pathname.startsWith('/assets/') ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('.ico') ||
    url.pathname.endsWith('.svg') ||
    url.pathname.endsWith('.woff2') ||
    url.pathname === '/manifest.webmanifest';

  if (!isStaticAsset) return;

  event.respondWith(
    caches.open(CACHE_NAME).then((cache) => cache.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request).then((res) => {
        const isHtml = (res.headers.get('content-type') || '').toLowerCase().includes('text/html');
        if (res.ok && !res.redirected && res.type === 'basic' && !isHtml) {
          return cache.put(request, res.clone()).catch(() => {}).then(() => res);
        }
        return res;
      });
    }))
  );
});
