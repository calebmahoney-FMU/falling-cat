// Service worker: lets the installed app run offline.
// On install it saves the game, the physics page and three.js; everything else
// (the results page's 17 MB survival data, etc.) is saved the first time it loads.
// Pages are served from the saved copy at once and refreshed in the background,
// so a new deploy shows up on the next launch. Bump VERSION to force a full refresh.
const VERSION = "falling-cat-20261208-133913";
const THREE = "https://cdn.jsdelivr.net/npm/three@0.147.0/build/three.min.js";
const CORE = [
  "./", "./index.html", "./physics.html", "./results.html", "./model0.html", "./js/model0.js", "./lessons.html", "./js/lessons.js", "./manifest.webmanifest",
  "./css/style.css",
  "./js/math3.js", "./js/physics.js", "./js/sim.js", "./js/pilots.js", "./js/narrator.js",
  "./js/render.js", "./js/scenery.js", "./js/ui.js", "./js/touch.js", "./js/game.js", "./js/models/model0game.js", "./js/plots.js", "./js/tips.js", "./js/paw.js", "./js/sound.js",
  "./sounds/meow.mp3", "./sounds/mewpurr.wav", "./sounds/purr.wav",
  "./sounds/garden.mp3", "./sounds/robin1.mp3", "./sounds/robin4.mp3", "./sounds/robin7.mp3",
  "./js/models/twoCylinder.js", "./js/models/modelA.js", "./js/models/modelB.js",
  "./js/models/modelC.js", "./js/models/modelD.js",
  "./lab/results/data.js",
  "./icons/icon-192.png", "./icons/icon-512.png",
  THREE,
];

// Every download bypasses the browser's HTTP cache (GitHub Pages lets browsers reuse files for
// 10 minutes), so a new version is saved as a complete, matching set of fresh files.
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(CORE.map((u) => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Stale-while-revalidate: answer from the cache if we have it, fetch a fresh copy
// in the background (and fall back to the network, then the cache, when offline).
self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin && req.url !== THREE) return;
  // Same-origin files are stored under their path without the query (?lesson=6 is the same page),
  // and re-fetched with "no-cache" so the server is always asked whether there is a newer copy.
  const same = url.origin === location.origin;
  const key = same ? url.origin + url.pathname : req.url;
  e.respondWith(
    caches.open(VERSION).then(async (cache) => {
      const hit = await cache.match(key);
      const fresh = fetch(same ? new Request(key, { cache: "no-cache" }) : req)
        .then((res) => { if (res.ok) cache.put(key, res.clone()); return res; })
        .catch(() => hit);
      if (hit) { e.waitUntil(fresh.catch(() => {})); return hit; }
      return fresh.then((res) => res || new Response("Offline", { status: 503 }));
    })
  );
});
