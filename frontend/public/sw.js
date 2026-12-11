/* MyFintessPal service worker – the app starts and runs without network.
 * The app may live in a sub-folder (GitHub Pages: /MyFitnessPal/), so every
 * path is resolved relative to this file.
 * - Install: ALL files of this version (index.html, JS, CSS, SQLite WASM, icons,
 *   manifest) are cached at once, so the app works offline right after the first visit.
 *   The build writes the file list and a version hash into this file (vite.config.ts).
 * - Start: always from the cache, never waiting for the network. A bad gym
 *   connection ("lie-fi") cannot slow the start down.
 * - Updates: the browser checks sw.js in the background. A new version is cached
 *   completely and used from the next start on.
 * Training data is NOT handled here; it lives in IndexedDB on the device.
 */
const VERSION = "__MFP_VERSION__";
const PRECACHE = /*__MFP_PRECACHE__*/ ["./", "./manifest.webmanifest", "./icons/icon.svg", "./icons/icon-192.png"];
const CACHE = "mfp-" + VERSION;
const BASE = new URL("./", self.location).pathname;

self.addEventListener("install", (e) => {
  e.waitUntil(
    caches.open(CACHE)
      // cache: "reload" bypasses the HTTP cache, so the files really belong to this version.
      .then((c) => c.addAll(PRECACHE.map((u) => new Request(u, { cache: "reload" }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("mfp-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin || !url.pathname.startsWith(BASE)) return;

  if (req.mode === "navigate") {
    // Cache first: start instantly; the network is only a fallback (e.g. no cache yet).
    e.respondWith(
      caches.open(CACHE)
        .then((c) => c.match(BASE, { ignoreVary: true }))
        .then((hit) => hit || fetch(req)),
    );
    return;
  }

  e.respondWith(
    caches.open(CACHE).then((c) => c.match(req, { ignoreSearch: true, ignoreVary: true })).then((hit) =>
      hit ||
      fetch(req).then((res) => {
        const rel = url.pathname.slice(BASE.length);
        if (res.ok && (rel.startsWith("assets/") || rel.startsWith("icons/"))) {
          const copy = res.clone(); // clone synchronously, before the body is consumed
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      }),
    ),
  );
});
