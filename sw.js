/* Service worker sederhana: app shell cache-first, three.js & font runtime-cache.
   Panggilan API (POST / domain lain selain CDN & font) TIDAK pernah di-cache. */
const VERSION = 'kooala-office-v24';
const SHELL = [
  './', './index.html', './manifest.json',
  './css/style.css',
  './js/config.js', './js/store.js', './js/proxy.js', './js/data.js', './js/clock.js', './js/seed.js', './js/reminders.js', './js/ai.js',
  './js/actions.js', './js/logo.js', './js/nav.js', './js/billiards.js', './js/scene.js', './js/ui.js', './js/main.js',
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png'
];
const CACHEABLE_HOSTS = ['cdnjs.cloudflare.com', 'fonts.googleapis.com', 'fonts.gstatic.com'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  if (!sameOrigin && !CACHEABLE_HOSTS.includes(url.hostname)) return; // API: langsung ke jaringan

  e.respondWith(
    caches.match(req).then((hit) => {
      const net = fetch(req).then((res) => {
        if (res && (res.ok || res.type === 'opaque')) {
          const copy = res.clone();
          caches.open(VERSION).then((c) => c.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => hit);
      return hit || net; // cache-first, lalu perbarui di latar belakang
    })
  );
});

/* ---- Web Push: pengingat jatuh tempo dari Cron Cloudflare (tanpa payload; teks umum agar data nasabah tidak lewat push) ---- */
self.addEventListener('push', (e) => {
  e.waitUntil(self.registration.showNotification('⚠️ Ada yg jatuh tempo', {
    body: 'Mili: ada nasabah yang perlu diingatkan. Buka Kooala Office untuk melihat daftarnya.',
    icon: './icons/icon-192.png', badge: './icons/icon-192.png', tag: 'kooala-due', renotify: true
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
    for (const c of list) { if ('focus' in c) return c.focus(); }
    return self.clients.openWindow('./');
  }));
});
