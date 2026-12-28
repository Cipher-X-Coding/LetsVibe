// Only for when there is no connection. Nothing is cached: reports are private and must never be stale.
const offline = `<!doctype html><html lang="fa" dir="rtl"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>روند</title>
<body style="font: 16px/2 sans-serif; text-align: center; padding: 4rem 1rem">
<h1>اتصال برقرار نیست</h1><p>اینترنت را بررسی کنید و دوباره تلاش کنید.</p><p><a href="">تلاش دوباره</a></p>`;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => new Response(offline, { headers: { 'content-type': 'text/html; charset=utf-8' } })));
});

self.addEventListener('push', (e) => {
  let message = {};
  try { message = e.data?.json() ?? {}; } catch { /* a malformed push is still a notification */ }
  const sound = message.sound === 'purchase' ? 'purchase' : 'system';
  const shown = self.registration.showNotification(message.title || 'روند', {
    body: message.body || '', tag: message.tag, data: { url: message.url || '/', sound },
    icon: '/icon-192.png', dir: 'rtl', lang: 'fa',
  });
  // Web Audio can play only in an open document. When the app is closed the
  // browser/OS controls the notification sound; showNotification remains the
  // portable path and we never claim a custom closed-app chime.
  const opened = self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    .then((clients) => {
      const client = clients.find((item) => item.visibilityState === 'visible') ?? clients[0];
      client?.postMessage({ type: 'ravand-notification', message: { ...message, sound } });
    }).catch(() => {});
  e.waitUntil(Promise.all([shown, opened]));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || '/', self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(async (open) => {
    if (!open.length) return self.clients.openWindow(url);
    await open[0].focus();
    return open[0].navigate(url).catch(() => self.clients.openWindow(url));
  }));
});
