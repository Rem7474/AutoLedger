// Stamped at Vite build time so every deployment produces a distinct SW byte-for-byte.
const BUILD_ID = '__AUTOLEDGER_BUILD_ID__';
const CACHE_NAME = `autoledger-${BUILD_ID}`;
// The files of the build, listed at build time: every page opens offline, visited before or not.
const BUILD_ASSETS = '__AUTOLEDGER_ASSETS__'.split(' ').filter((path) => path.startsWith('/'));
// Kept by the app itself (services/savedReads.ts)
const SAVED_READS = 'saved-reads';
// How long a silent server is waited for before the app opens from its copy
const NAVIGATION_TIMEOUT_MS = 4000;
const OFFLINE_SHELL = ['/index.html', '/manifest.json', '/favicon.svg', '/pwa-icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await cache.addAll(OFFLINE_SHELL);
      // A file that does not come is fetched when its page opens: it must not hold back the update
      await Promise.all(BUILD_ASSETS.map((path) => cache.add(path).catch(() => {})));
    })
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      const staleCaches = keys.filter((key) => key !== CACHE_NAME && key !== SAVED_READS);
      await Promise.all(staleCaches.map((key) => caches.delete(key)));
      await self.clients.claim();
    })()
  );
});

function isExpectedContentType(request, response) {
  const path = new URL(typeof request === 'string' ? request : request.url, self.location.origin).pathname;
  const type = response.headers.get('content-type') || '';
  if (path.endsWith('.css')) return type.includes('text/css');
  if (path.endsWith('.js')) return type.includes('javascript');
  if (path === '/index.html') return type.includes('text/html');
  return true;
}

// A file is the same for every request: the Vary header (Origin, Accept-Encoding) must not hide the copy
const fromCache = (request) => caches.match(request, { ignoreVary: true });

function putInCache(request, response) {
  // Never store an HTML fallback under a CSS/JS URL
  if (response && response.status === 200 && response.type === 'basic' && isExpectedContentType(request, response)) {
    const copy = response.clone();
    caches.open(CACHE_NAME)
      .then((cache) => cache.put(request, copy))
      // A failed cache write (quota) only loses the offline copy
      .catch((err) => console.warn('[sw] cache write failed', request.url || request, err));
  }
  return response;
}

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);

  // Never cache API calls
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api')) {
    return;
  }

  // Navigations: network first so a new deployment is picked up immediately, cached shell when offline
  if (event.request.mode === 'navigate') {
    const network = fetch(event.request).then((response) => putInCache('/index.html', response));
    const copy = () => fromCache('/index.html');
    const late = new Promise((resolve) => setTimeout(resolve, NAVIGATION_TIMEOUT_MS)).then(copy).then((page) => page || network);
    event.respondWith(Promise.race([network, late]).catch(copy));
    return;
  }

  // Hashed build assets are immutable: cache first
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      fromCache(event.request).then((cached) => cached || fetch(event.request).then((response) => putInCache(event.request, response)))
    );
    return;
  }

  // Other static files: network first, cache fallback
  event.respondWith(
    fetch(event.request)
      .then((response) => putInCache(event.request, response))
      .catch(() => fromCache(event.request))
  );
});
