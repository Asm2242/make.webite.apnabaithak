const CACHE = 'asm-counter-v5';
const BASE = '/studio/pos/';
const ASSETS = [BASE, ...['counter.css', 'counter.js', 'model.js', 'register.js', 'desktop.js', 'cloud.js', 'shared.js', 'language.js', 'manifest.webmanifest', 'icon-512.png'].map(path => BASE + path), '/assets/asm-logo-icon.png', '/assets/manrope.woff2'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith('asm-counter-') && key !== CACHE).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.origin !== location.origin) return;
  const path = url.pathname === BASE + 'index.html' ? BASE : url.pathname;
  if (!ASSETS.includes(path)) return;
  event.respondWith((async () => {
    try {
      return await fetch(event.request);
    } catch {
      const cache = await caches.open(CACHE);
      return (await cache.match(path)) || Response.error();
    }
  })());
});
