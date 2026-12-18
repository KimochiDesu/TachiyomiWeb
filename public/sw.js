// Offline app shell for Tachiyomi Web. Pages/covers of downloaded chapters live in IndexedDB.
// Every file of the build (offline-files.json) is saved up front, and again after each update of the site, so the
// whole site opens without a connection, not just the screens already opened.
const CACHE = 'tachiyomi-web-v6';

/** Saves the files of the current build that aren't saved yet, and drops those of older builds. */
async function saveAll() {
  const res = await fetch('/offline-files.json', { cache: 'no-store' });
  if (!res.ok) return;
  const files = await res.json();
  const c = await caches.open(CACHE);
  const have = await c.keys();
  const wanted = new Set(files);
  await Promise.all(have.filter((r) => new URL(r.url).pathname.startsWith('/assets/') && !wanted.has(new URL(r.url).pathname)).map((r) => c.delete(r)));
  const saved = new Set(have.map((r) => new URL(r.url).pathname));
  await Promise.all(files.filter((f) => !saved.has(f)).map((f) => c.add(f).catch(() => {})));
}
// answered live by the server every time: never cached here (/__ is sign-in and accounts)
const LIVE = ['/proxy', '/ext/', '/sync', '/recs', '/__'];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(['/', '/icon.svg', '/manifest.webmanifest']))
      .then(() => saveAll().catch(() => {})),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

// the page asks after each load: a new build's files are saved then (sw.js itself doesn't change between builds)
self.addEventListener('message', (e) => {
  if (e.data?.type === 'save-offline') e.waitUntil(saveAll().catch(() => {}));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (url.pathname === '/offline-files.json') return;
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
