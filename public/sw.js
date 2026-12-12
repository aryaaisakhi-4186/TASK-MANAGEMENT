const CACHE_NAME = 'taskvaani-pwa-v4';
const ASSETS_TO_CACHE = [
  './',
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './icon-192-maskable.png',
  './icon-512-maskable.png',
  './apple-touch-icon.png'
];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.allSettled(ASSETS_TO_CACHE.map((url) => cache.add(url)));
    })
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((k) => {
          if (k !== CACHE_NAME) return caches.delete(k);
        })
      );
    })
  );
  self.clients.claim();
  scheduleNext1030Alarm();
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;

  const reqUrl = new URL(e.request.url);
  if (reqUrl.origin !== self.location.origin) return;
  if (reqUrl.pathname.includes('/api/') || reqUrl.pathname.endsWith('online-db.json')) {
    return;
  }

  e.respondWith(
    fetch(e.request)
      .then((networkRes) => {
        if (networkRes && networkRes.status === 200 && networkRes.type === 'basic') {
          const copy = networkRes.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(e.request, copy)).catch(() => {});
        }
        return networkRes;
      })
      .catch(async () => {
        const cached = await caches.match(e.request);
        if (cached) return cached;
        if (e.request.mode === 'navigate') {
          return caches.match('./index.html');
        }
        return Response.error();
      })
  );
});

// Background 10:30 AM Statutory Compliance Alarm Scheduler
// Reruns even when the app tab is inactive/backgrounded
function scheduleNext1030Alarm() {
  try {
    const now = new Date();
    const nextAlarm = new Date();
    nextAlarm.setHours(10, 30, 0, 0);
    if (now.getTime() >= nextAlarm.getTime()) {
      nextAlarm.setDate(nextAlarm.getDate() + 1);
    }
    const delay = Math.max(1000, nextAlarm.getTime() - now.getTime());
    setTimeout(() => {
      if (self.registration && self.registration.showNotification) {
        self.registration.showNotification('10:30 AM Statutory Deadline Reminder', {
          body: 'Daily Compliance Alert: Statutory due dates & priority client tasks require attention today.',
          icon: './icon-192.png',
          badge: './icon-192.png',
          vibrate: [300, 100, 300, 100, 300],
          tag: 'statutory-1030-alarm',
          requireInteraction: true,
          data: { url: './' }
        });
      }
      scheduleNext1030Alarm();
    }, delay);
  } catch (err) {
    console.warn('SW Alarm scheduling error:', err);
  }
}

// When user clicks the background notification, open or focus the app
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = (self.registration && self.registration.scope) || './';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url && 'focus' in client) {
          return client.focus();
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(targetUrl);
      }
    })
  );
});
