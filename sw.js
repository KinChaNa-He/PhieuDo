// Service worker: lưu toàn bộ app vào bộ nhớ đệm để chạy offline. build.py điền VERSION và FILES.
// Dữ liệu công trình không đi qua đây (nằm trong IndexedDB).
const VERSION = "phieu-do-20261217-22a6fbe8";
const FILES = ["./", "./app.css", "./icons/icon-180.png", "./icons/icon-192.png", "./icons/icon-512.png", "./index.html", "./js/app.js", "./js/browser.js", "./js/db.js", "./js/draw2d.js", "./js/element.js", "./js/pan.js", "./js/sketch.js", "./js/survey.js", "./js/view3d.js", "./js/viewer.js", "./js/views2d.js", "./js/zip.js", "./manifest.webmanifest", "./templates.json", "./vendor/mulish/Mulish-vn.ttf", "./vendor/mulish/OFL.txt", "./vendor/mulish/README.txt", "./vendor/three/LICENSE", "./vendor/three/OrbitControls.js", "./vendor/three/README.txt", "./vendor/three/three.core.js", "./vendor/three/three.module.min.js"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (e) => {
  if (e.data === "skip-waiting") self.skipWaiting();
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  if (req.mode === "navigate") {
    e.respondWith(caches.match("./index.html").then((r) => r || fetch(req)));
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then((r) => r || fetch(req)));
});
