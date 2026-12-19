const CACHE_NAME = 'oxflashcards-v422';
const DATA_CACHE_NAME = 'oxflashcards-data-v3';
const STATIC_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './styles-grammar-ux.css',
  './styles-polish.css',
  './styles-learn-v2.css',
  './script.js',
  './grammar-data.js',
  './grammar-curriculum-v2.js',
  './grammar-exam-data.js',
  './grammar-dialogues.js',
  './og-image.png',
  './icon-192.png',
  './icon-512.png',
  './manifest.json'
];
const CHART_JS_URL = 'https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js';

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await cache.addAll(STATIC_ASSETS);
      try {
        await cache.add(CHART_JS_URL);
      } catch (_) {
        // Ignore optional CDN pre-cache failure when installing offline
      }
      try {
        const dataCache = await caches.open(DATA_CACHE_NAME);
        const existingData = await dataCache.match('./data.js');
        if (!existingData) {
          await dataCache.add('./data.js');
        }
      } catch (_) {
        // Ignore optional large data pre-cache failure when installing offline
      }
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME && key !== DATA_CACHE_NAME) {
            return caches.delete(key);
          }
        })
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  // Never intercept non-GET requests
  if (event.request.method !== 'GET') return;

  let reqUrl;
  try {
    reqUrl = new URL(event.request.url);
  } catch (_) {
    return;
  }

  // Bypass cross-origin Google/Firebase APIs & SDKs except pinned Chart.js & Google Fonts (Stale-While-Revalidate)
  const isFontAsset = reqUrl.origin === 'https://fonts.googleapis.com' || reqUrl.origin === 'https://fonts.gstatic.com';
  if (reqUrl.origin !== self.location.origin) {
    if (reqUrl.href === CHART_JS_URL || isFontAsset) {
      event.respondWith(
        caches.match(event.request).then((cached) => {
          const networkFetch = fetch(event.request).then((res) => {
            if (res && (res.status === 200 || (isFontAsset && res.type === 'opaque'))) {
              const copy = res.clone();
              event.waitUntil(
                caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy)).catch(() => {})
              );
            }
            return res;
          }).catch(() => cached || new Response('', { status: 503, statusText: 'Offline' }));
          if (cached) {
            event.waitUntil(networkFetch);
            return cached;
          }
          return networkFetch;
        })
      );
    }
    return;
  }

  // Never intercept Firebase reserved auth handler paths, Admin/Agent HQ files, or local API endpoints
  if (
    reqUrl.pathname.includes('/__/') ||
    reqUrl.pathname.endsWith('/admin.html') ||
    reqUrl.pathname.endsWith('/admin.js') ||
    reqUrl.pathname.endsWith('/agent-hq.html') ||
    reqUrl.pathname.endsWith('/agent-hq.js') ||
    reqUrl.pathname.startsWith('/api/')
  ) return;

  // Heavy data bundle (data.js ~6.5MB): Stale-While-Revalidate in dedicated cache for instant cold start + silent refresh
  if (reqUrl.pathname.endsWith('/data.js') || reqUrl.pathname === '/data.js') {
    event.respondWith(
      caches.open(DATA_CACHE_NAME).then((dataCache) =>
        dataCache.match(event.request).then((cached) => {
          const networkFetch = fetch(event.request).then((res) => {
            if (res && res.status === 200 && res.type === 'basic') {
              const copy = res.clone();
              event.waitUntil(dataCache.put(event.request, copy).catch(() => {}));
            }
            return res;
          }).catch(() => cached || new Response('', { status: 503, statusText: 'Offline' }));
          if (cached) {
            event.waitUntil(networkFetch);
            return cached;
          }
          return networkFetch;
        })
      )
    );
    return;
  }

  // HTML Document / Navigation: Network-First with snappy 2000ms Lie-Fi fallback
  const isDocument = event.request.mode === 'navigate'
    || reqUrl.pathname.endsWith('/')
    || reqUrl.pathname.endsWith('/index.html');

  if (isDocument) {
    event.respondWith(
      (async () => {
        const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const tid = ctrl ? setTimeout(() => ctrl.abort(), 2000) : null;
        try {
          const networkResponse = await fetch(event.request, ctrl ? { signal: ctrl.signal } : undefined);
          if (networkResponse && networkResponse.status === 200 && networkResponse.type === 'basic') {
            const responseToCache = networkResponse.clone();
            event.waitUntil(
              caches.open(CACHE_NAME).then((cache) => cache.put(event.request, responseToCache)).catch(() => {})
            );
          }
          return networkResponse;
        } catch (_) {
          const cachedResponse = await caches.match(event.request) || await caches.match('./index.html');
          if (cachedResponse) return cachedResponse;
          return new Response('', { status: 503, statusText: 'Offline' });
        } finally {
          if (tid) clearTimeout(tid);
        }
      })()
    );
    return;
  }

  // Static App Assets (.css, .js, icons, manifest): Instant Stale-While-Revalidate (<50ms from cache)
  event.respondWith(
    caches.open(CACHE_NAME).then((cache) =>
      cache.match(event.request).then((cached) => {
        const networkFetch = fetch(event.request).then((res) => {
          if (res && res.status === 200 && res.type === 'basic') {
            const copy = res.clone();
            event.waitUntil(cache.put(event.request, copy).catch(() => {}));
          }
          return res;
        }).catch(() => cached || new Response('', { status: 503, statusText: 'Offline' }));

        if (cached) {
          event.waitUntil(networkFetch);
          return cached;
        }
        return networkFetch;
      })
    )
  );
});
