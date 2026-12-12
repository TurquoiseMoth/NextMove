const CACHE_VERSION = "nextmove-v5";
const APP_SHELL = [
  "./",
  "./index.html",
  "./styles.css",
  "./app.js",
  "./manifest.webmanifest",
  "./offline.html",
  "./offline.css",
  "./src/data/database.js",
  "./src/data/task-repository.js",
  "./src/data/focus-repository.js",
  "./src/data/settings-repository.js",
  "./src/data/backup-repository.js",
  "./src/data/game-repository.js",
  "./src/domain/task.js",
  "./src/domain/task-recurrence.js",
  "./src/domain/schedule.js",
  "./src/domain/focus-session.js",
  "./src/domain/review.js",
  "./src/domain/signal-run.js",
  "./src/features/calendar/calendar-view.js",
  "./src/features/focus/focus-controller.js",
  "./src/features/review/review-view.js",
  "./src/features/signal-run/signal-run-controller.js",
  "./src/services/backup-service.js",
  "./src/services/preferences-service.js",
  "./src/services/audio-service.js",
  "./assets/icons/icon.svg",
  "./assets/icons/icon-orbit.svg",
  "./assets/icons/icon-chevron.svg",
  "./assets/icons/icon-192.png",
  "./assets/icons/icon-512.png",
  "./assets/icons/icon-maskable-512.png",
  "./assets/fonts/AtkinsonHyperlegible-Regular.ttf",
  "./assets/fonts/AtkinsonHyperlegible-Bold.ttf",
  "./assets/fonts/OFL.txt",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => cache.addAll(APP_SHELL)),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== CACHE_VERSION)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

async function networkFirstNavigation(request) {
  try {
    const response = await fetch(request);
    const cache = await caches.open(CACHE_VERSION);
    cache.put("./index.html", response.clone());
    return response;
  } catch {
    const cached = await caches.match("./index.html");
    if (cached) return cached;
    const offline = await caches.match("./offline.html");
    return offline || Response.error();
  }
}

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;

  const response = await fetch(request);
  if (response.ok && response.type === "basic") {
    const cache = await caches.open(CACHE_VERSION);
    cache.put(request, response.clone());
  }
  return response;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(networkFirstNavigation(request));
    return;
  }

  event.respondWith(
    cacheFirst(request).catch(async () => {
      const cached = await caches.match(request);
      return cached || Response.error();
    }),
  );
});
