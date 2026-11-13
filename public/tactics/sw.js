// Rowano Tactics service worker: alleen eigen cache onder /tactics/, raakt Weerzone nooit aan.
const CACHE = "rowano-tactics-weerzone-v13";
const PREFIX = "rowano-tactics-";
const BASE = "/tactics/";
const ASSETS = [
  "/tactics/index.html",
  "/tactics/styles.css",
  "/tactics/js/model.js",
  "/tactics/js/minutes.js",
  "/tactics/js/planner.js",
  "/tactics/js/store.js",
  "/tactics/js/ui.js",
  "/tactics/js/ui-live.js",
  "/tactics/js/ui-season.js",
  "/tactics/manifest.webmanifest",
];
// iconen: mooi als ze er zijn, maar de installatie mag er niet op stuklopen
const OPTIONAL = ["/tactics/icon-192.png", "/tactics/icon-512.png", "/tactics/apple-touch-icon.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((c) => c.addAll(ASSETS).then(() => Promise.allSettled(OPTIONAL.map((u) => c.add(u)))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith(PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const put = (req, res) => {
  if (res.ok) {
    const copy = res.clone();
    caches.open(CACHE).then((c) => c.put(req, copy)).catch(() => {});
  }
  return res;
};

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(BASE)) return;
  if (req.mode === "navigate" || url.pathname.endsWith(".html")) {
    // pagina: eerst netwerk (updates komen meteen door), offline uit de cache
    event.respondWith(
      fetch(req).then((res) => put(req, res)).catch(() => caches.match(req, { ignoreSearch: true }).then((hit) => hit || caches.match("/tactics/index.html"))),
    );
    return;
  }
  // scripts, css, iconen: eerst cache, anders netwerk
  event.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => put(req, res))));
});
