'use strict';
// Network-only service worker: it stores nothing (no cache, no private data), so an update is picked up on the next load.
// Web Push (R02K): a push carries NO data. The worker shows one fixed, generic notice and stores nothing; tapping it opens My orders.
// When the network is unavailable it shows a short static notice instead of the browser error page.
const OFFLINE = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline | Tentaship Commerce</title></head><body style="font-family:system-ui,sans-serif;margin:2rem;line-height:1.5"><h1>You are offline</h1><p>Tentaship Commerce needs an internet connection. Nothing was saved on this device. Check your connection and try again.</p><p><a href="/discover">Try again</a></p></body></html>';
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', event => {
 if (event.request.method === 'GET' && event.request.mode === 'navigate' && new URL(event.request.url).origin === self.location.origin)
  event.respondWith(fetch(event.request).catch(() => new Response(OFFLINE, {status: 503, headers: {'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store'}})));
});
self.addEventListener('push', event => {
 event.waitUntil(self.registration.showNotification('Tentaship Commerce', {body: 'One of your orders has an update.', tag: 'tcdc-order-update', icon: '/assets/app-192.png'}));
});
self.addEventListener('notificationclick', event => {
 event.notification.close();
 event.waitUntil(self.clients.openWindow('/track-order'));
});
