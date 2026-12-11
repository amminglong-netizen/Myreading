/* Offline support for the web build: hashed bundles cache-first, pages network-first. */
const CACHE = 'novel-reader-%VERSION%';
const SCOPE = self.registration.scope;

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll([SCOPE, SCOPE + 'manifest.json'])).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    // Keep the previous version's cache too: an open page of the old version may still need its files.
    caches
      .keys()
      .then((keys) => {
        const old = keys.filter((k) => k.startsWith('novel-reader-') && k !== CACHE).sort();
        return Promise.all(old.slice(0, -1).map((k) => caches.delete(k)));
      })
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || !req.url.startsWith(self.location.origin)) return;
  if (req.mode === 'navigate') {
    e.respondWith(navigate(req));
    return;
  }
  e.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
    ),
  );
});

// Pages: try the network (bypassing GitHub Pages' 10-minute HTTP cache so an update is seen at once),
// but if it is slow or unreachable, open the saved copy after a few seconds so the app still starts.
async function navigate(req) {
  const saved = await caches.match(SCOPE);
  const net = fetch(req, { cache: 'no-store' }).then((res) => {
    if (res.ok) {
      const copy = res.clone();
      caches.open(CACHE).then((c) => c.put(SCOPE, copy));
    }
    return res;
  });
  if (!saved) return net;
  const timeout = new Promise((resolve) => setTimeout(() => resolve(saved), 3500));
  return Promise.race([net.catch(() => saved), timeout]);
}
