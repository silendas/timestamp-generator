const CACHE_NAME = "timestamp-cam-v2";

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll([
        "/",
        "/icon-192.png",
        "/icon-512.png",
        "/logo.png",
        "/shutter-sound.mp3",
        "/shutter-sound-2.mp3",
        "/shutter-sound-3.mp3",
        "/shutter-sound-4.mp3",
      ]);
    })
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.pathname.startsWith("/api/")) return;

  event.respondWith(
    fetch(event.request).catch(() => caches.match(event.request))
  );
});
