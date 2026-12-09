/* MyFintessPal service worker – makes the app work fully offline.
 * The app may live in a sub-folder (GitHub Pages: /MyFitnessPal/), so every
 * path is resolved relative to this file.
 * - Navigations: network-first (fresh index.html after an update), cached fallback offline.
 * - assets/ and icons/: file names contain a content hash -> cache-first.
 * Training data is NOT handled here; it lives in IndexedDB.
 */
const CACHE = "mfp-shell-v2";
const BASE = new URL("./", self.location).pathname;
const SHELL = ["./", "./manifest.webmanifest", "./icons/icon.svg", "./icons/icon-192.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin || !url.pathname.startsWith(BASE)) return;

  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone(); // clone synchronously, before the body is consumed
            caches.open(CACHE).then((c) => c.put(BASE, copy));
          }
          return res;
        })
        .catch(() => caches.match(BASE)),
    );
    return;
  }

  const rel = url.pathname.slice(BASE.length);
  if (rel.startsWith("assets/") || rel.startsWith("icons/")) {
    e.respondWith(
      caches.match(req).then((hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        }),
      ),
    );
  }
});
