const SW_VERSION = 'earlybird-pwa-v1-20260321-02';
const STATIC_CACHE = `${SW_VERSION}-static`;
const RUNTIME_CACHE = `${SW_VERSION}-runtime`;
const OFFLINE_URL = '/offline.html';

const PRECACHE_URLS = [
    '/',
    '/index.html',
    '/offline.html',
    '/manifest.webmanifest',
    '/css/styles.css',
    '/js/utils.js',
    '/js/auth.js',
    '/js/api.js',
    '/img/earlybird-logo.svg',
    '/img/google.svg'
];

function normalizeCacheRequest(request) {
    const url = new URL(request.url);
    return new Request(url.origin + url.pathname, { method: 'GET' });
}

function isCacheableStaticAsset(request) {
    if (request.method !== 'GET') return false;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return false;
    if (url.pathname.startsWith('/api/')) return false;
    if (request.mode === 'navigate') return false;
    return /\.(?:css|js|png|jpg|jpeg|gif|svg|ico|webp|woff2?|ttf|webmanifest)$/i.test(url.pathname);
}

self.addEventListener('install', (event) => {
    event.waitUntil((async () => {
        const cache = await caches.open(STATIC_CACHE);
        await cache.addAll(PRECACHE_URLS);
        await self.skipWaiting();
    })());
});

self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        const keys = await caches.keys();
        await Promise.all(
            keys
                .filter((key) => key !== STATIC_CACHE && key !== RUNTIME_CACHE)
                .map((key) => caches.delete(key))
        );
        await self.clients.claim();
    })());
});

self.addEventListener('fetch', (event) => {
    const { request } = event;
    const url = new URL(request.url);

    if (request.method !== 'GET') return;
    if (url.origin !== self.location.origin) return;
    if (url.pathname.startsWith('/api/')) return;

    if (request.mode === 'navigate') {
        event.respondWith((async () => {
            try {
                const networkResponse = await fetch(request);
                const cache = await caches.open(RUNTIME_CACHE);
                cache.put(request, networkResponse.clone()).catch(() => {});
                return networkResponse;
            } catch (_error) {
                const runtimeCache = await caches.open(RUNTIME_CACHE);
                const cachedPage = await runtimeCache.match(request, { ignoreSearch: true });
                if (cachedPage) return cachedPage;
                const staticCache = await caches.open(STATIC_CACHE);
                const offlinePage = await staticCache.match(OFFLINE_URL);
                return offlinePage || Response.error();
            }
        })());
        return;
    }

    if (!isCacheableStaticAsset(request)) return;

    event.respondWith((async () => {
        const staticCache = await caches.open(STATIC_CACHE);
        const runtimeCache = await caches.open(RUNTIME_CACHE);
        try {
            const networkResponse = await fetch(request);
            runtimeCache.put(request, networkResponse.clone()).catch(() => {});
            return networkResponse;
        } catch (_error) {
            const normalizedRequest = normalizeCacheRequest(request);
            const cached = (await runtimeCache.match(request))
                || (await staticCache.match(request))
                || (await runtimeCache.match(normalizedRequest))
                || (await staticCache.match(normalizedRequest));
            return cached || Response.error();
        }
    })());
});

