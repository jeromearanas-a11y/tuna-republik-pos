// Retired. An older version of this site installed an offline cache that kept serving old copies of the app.
// This replacement deletes that cache (page files only; POS data in local storage is not touched), removes itself,
// and reloads open pages so they load the current version.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) await caches.delete(k);
    await self.registration.unregister();
    for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url).catch(() => {});
  })());
});
