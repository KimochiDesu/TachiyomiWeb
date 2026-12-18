// Offline app shell for Tachiyomi Web. Pages/covers of downloaded chapters live in IndexedDB.
const CACHE = 'tachiyomi-web-v5';
// answered live by the server every time: never cached here (/__ is sign-in and accounts)
const LIVE = ['/proxy', '/ext/', '/sync', '/recs', '/__'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', '/icon.svg', '/manifest.webmanifest'])));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || LIVE.some((p) => url.pathname.startsWith(p))) return;
  if (e.request.mode === 'navigate') {
    // network first for the page, fall back to the cached shell when offline
    e.respondWith(
      fetch(e.request)
        .then((res) => {
          // not the sign-in page
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put('/', copy));
          }
          return res;
        })
        .catch(() => caches.match('/')),
    );
    return;
  }
  // assets are content-hashed: cache first
  e.respondWith(
    caches.match(e.request).then(
      (hit) =>
        hit ||
        fetch(e.request).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(e.request, copy));
          }
          return res;
        }),
    ),
  );
});

// notifications from the server: new chapters (server/updater.mjs), and Social's (server/social.mjs)
self.addEventListener('push', (e) => {
  let msg = {};
  try {
    msg = e.data ? e.data.json() : {};
  } catch {}
  e.waitUntil(
    self.registration.showNotification(msg.title || 'Tachiyomi Web', {
      body: msg.body || '',
      icon: '/icon.svg',
      badge: '/icon.svg',
      tag: msg.tag || 'tachiyomi-web',
      // Social: "Bob: 3 new messages" replacing "Bob: hi" still sounds
      renotify: !!msg.renotify && !!msg.tag,
      data: { url: msg.url || '/updates' },
    }),
  );
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || '/updates', location.origin).href;
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const open = list.find((c) => new URL(c.url).origin === location.origin);
      if (open) return open.focus().then((c) => c.navigate(url));
      return self.clients.openWindow(url);
    }),
  );
});
