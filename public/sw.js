// Self-unregistering cleanup Service Worker:
// Ensures any older StudyFey Android WebView or browser install that previously
// registered `studyfey-cache-v1` immediately purges stale caches and unregisters itself
// so APK updates always render the latest bundled UI and JS immediately.
self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.map((key) => caches.delete(key))))
      .then(() => self.registration.unregister())
      .then(() => self.clients.claim())
      .catch(() => {})
  );
});
