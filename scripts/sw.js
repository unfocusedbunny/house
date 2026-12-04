// The offline copy: keeps the app and the house on this device, so it opens with no signal (Mimi, Dec 4:
// "for just finding things", not for adding). Your list itself is saved by the app (src/data/saved.ts).
// vite.config.ts fills in the file list and the version at build time; a new version replaces the old copy.
const FILES = __FILES__;
const CACHE = 'ow-__VERSION__';
// the page and the model list can change without a new name: ask the server first
const FRESH = ['/', '/model/manifest.json'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => c.addAll(FILES.map(f => new Request(f, { cache: FRESH.includes(f) ? 'no-cache' : 'default' }))))
    .then(() => self.skipWaiting()));
});
// The copy before this one stays too (one version back): a page that was already open still needs its files.
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => { const old = keys.filter(k => k.startsWith('ow-') && k !== CACHE); return Promise.all(old.slice(0, -1).map(k => caches.delete(k))); })
    .then(() => self.clients.claim()));
});

// The network first, so a new version shows at once; the saved copy if there's no answer (or none within
// 4 seconds, for a signal that's there but barely).
function networkFirst(req, key) {
  return new Promise(resolve => {
    let done = false;
    const give = r => { if (!done && r) { done = true; resolve(r); } };
    const saved = () => caches.match(key, { cacheName: CACHE });
    const t = setTimeout(() => saved().then(give), 4000);
    fetch(req).then(r => { clearTimeout(t); return r.ok ? give(r) : saved().then(c => give(c || r)); })   // a server error: the copy
      .catch(() => { clearTimeout(t); saved().then(r => give(r || Response.error())); });
  });
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;   // the database and logins are never touched
  if (req.mode === 'navigate') { e.respondWith(networkFirst(req, '/')); return; }
  if (FRESH.includes(url.pathname)) { e.respondWith(networkFirst(req, url.pathname)); return; }
  // everything else: this version's copy, else the one before (for a page that was already open), else the network
  e.respondWith(caches.match(url.pathname, { cacheName: CACHE }).then(r => r || caches.match(url.pathname)).then(r => r || fetch(req)));
});
