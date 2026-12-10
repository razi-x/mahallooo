self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));

self.addEventListener('push', event => {
  if (!event.data) return;
  let message;
  try { message = event.data.json(); } catch { return; }
  event.waitUntil(self.registration.showNotification(message.title, {
    body: message.body, tag: message.tag, icon: '/icon-192.png', data: { url: message.url }
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  let target;
  try { target = new URL(event.notification.data.url, self.location.origin); } catch { return; }
  if (target.origin === self.location.origin && target.pathname === '/') {
    event.waitUntil(self.clients.openWindow(target.href));
  }
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.mode !== 'navigate' || request.method !== 'GET' || new URL(request.url).pathname !== '/') return;
  event.respondWith(fetch(request).catch(() => new Response(
    '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Mahallu</title><h1>Mahallu</h1><p>Connect to the network and reload to open Mahallu.</p><p lang="ml">മഹല്ല് തുറക്കാൻ നെറ്റ്‌വർക്കിൽ ബന്ധിപ്പിച്ച് പേജ് വീണ്ടും തുറക്കുക.</p></html>',
    { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } }
  )));
});
