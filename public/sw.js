/* DARTime service worker.
   The page itself is network first, so a redeploy always shows the newest version (cached copy only when offline).
   Versioned files (app.css?v=, app.js?v=), images and fonts are served from cache first, so the kiosk opens instantly. */
const C = 'dartime-v11';
const CORE = ['./', 'app.css?v=4.5.0', 'app.js?v=4.5.0', 'assets/mark.svg', 'assets/dar-seal-128.png', 'manifest.webmanifest'];
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil(caches.open(C).then(c => c.addAll(CORE)).catch(() => {})); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== C).map(k => caches.delete(k)))).then(() => self.clients.claim())));
const put = (r, res) => { if (res && res.ok && (res.type === 'basic' || res.type === 'cors')) { const cp = res.clone(); caches.open(C).then(c => c.put(r, cp)); } return res; };
self.addEventListener('fetch', e => {
  const r = e.request; if (r.method !== 'GET') return;
  const u = new URL(r.url);
  if (u.origin === location.origin && u.pathname.startsWith('/api/')) return;
  const sameOrigin = u.origin === location.origin;
  const fonts = u.hostname === 'fonts.googleapis.com' || u.hostname === 'fonts.gstatic.com';
  if (!sameOrigin && !fonts) return;
  const staticFile = fonts || u.search.includes('v=') || /\/(assets|vendor)\//.test(u.pathname);
  if (staticFile) {
    e.respondWith(caches.match(r).then(m => m || fetch(r).then(res => put(r, res))));
    return;
  }
  e.respondWith(fetch(r).then(res => put(r, res)).catch(() => caches.match(r).then(m => m || caches.match('./'))));
});
