/* Keeps the app itself available when Wi-Fi drops. Counts still wait in the app's own queue. */
const CACHE = 'jdwine-v12';
const SHELL = [
  './', 'index.html', 'app.css', 'app.js', 'manifest.webmanifest',
  'fonts/merriweather-latin-400-normal.woff2', 'fonts/merriweather-latin-400-italic.woff2',
  'fonts/merriweather-latin-700-normal.woff2', 'fonts/merriweather-latin-700-italic.woff2',
  'fonts/merriweather-latin-900-normal.woff2',
  'fonts/merriweather-latin-300-normal.woff2', 'fonts/merriweather-latin-300-italic.woff2',
  'icons/icon-192.png', 'icons/icon-512.png'
];

self.addEventListener('install', (e) => {
  // cache: 'reload' skips the browser's 10-minute copy, so an update always gets the new files.
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// Same-site files: answer from the cache at once, then refresh the cache in the background.
// Everything else (the Google Sheet script) always goes to the network.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(caches.open(CACHE).then(async (cache) => {
    const hit = await cache.match(e.request, { ignoreSearch: true });
    const fresh = fetch(e.request, { cache: 'no-cache' }).then((res) => { if (res && res.ok) cache.put(e.request, res.clone()); return res; }).catch(() => hit);
    return hit || fresh;
  }));
});
