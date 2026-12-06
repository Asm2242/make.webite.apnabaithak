const CACHE = 'asm-technologies-v4';
const ASSETS = ['/', '/index.html', '/pricing.html', '/about.html', '/contact.html', '/js/main.js', '/asm.css', '/asm.js', '/assets/asm-logo.webp', '/assets/asm-logo-hero.webp', '/assets/manrope.woff2', '/services.html', '/work.html', '/studio/index.html', '/studio/studio.js', '/studio/studio.css'];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(ASSETS).catch(() => {});
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if ((key.startsWith('make-websites-') || key.startsWith('asm-technologies-')) && key !== CACHE) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || !ASSETS.includes(new URL(request.url).pathname) || new URL(request.url).origin !== self.location.origin) return;
  event.respondWith((async () => {
    try {
      const response = await fetch(request);
      if (response.ok) {
        const cache = await caches.open(CACHE);
        await cache.put(request, response.clone()).catch(() => {});
      }
      return response;
    } catch {
      return (await caches.match(request, { ignoreSearch: true })) || Response.error();
    }
  })());
});
