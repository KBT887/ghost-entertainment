// Ghost Staff service worker. Only the staff pages (/door, /revenue, /admin, /staff) and their files are handled;
// the public site, ticket checkout and every /api call pass straight through to the network, untouched.
// Network first, so staff always get the newest version; the saved copy is only used when the signal drops.
const CACHE = 'ghost-staff-v3';
const STAFF_PAGES = ['/door', '/revenue', '/admin', '/access', '/staff'];
const STAFF_FILES = /^\/(js\/(door|revenue|admin|access|insights|common|qr-scan|cap)\.js|js\/vendor\/jsQR\.js|styles\.css|app\/.*|assets\/(logo-alpha\.webp|favicon\.svg))$/;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(STAFF_PAGES)).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith('ghost-staff-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  const page = req.mode === 'navigate' && STAFF_PAGES.includes(url.pathname.replace(/\/$/, ''));
  const file = STAFF_FILES.test(url.pathname);
  if (!page && !file) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    // pages are saved under their bare path, so /door?data=... (Square coming back) still has a copy offline
    const keyReq = page ? new Request(url.pathname.replace(/\/$/, '')) : req;
    try {
      const res = await fetch(req);
      if (res.ok) cache.put(keyReq, res.clone()).catch(() => {});
      return res;
    } catch (err) {
      const hit = await cache.match(keyReq, { ignoreSearch: !page });
      if (hit) return hit;
      throw err;
    }
  })());
});
