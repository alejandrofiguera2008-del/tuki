// Tuki · service worker: la app abre al instante y también sin conexión.
// Los datos en vivo (Supabase, YouTube, audio) nunca se guardan aquí.
const VER = "tuki-v4";
const IMG = "tuki-img";
const IMG_HOSTS = ["i.ytimg.com", "usercontent.jamendo.com", "imgjam.com"];
const SHELL = ["/", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png", "/apple-touch-icon.png"];
const CDN = ["cdn.jsdelivr.net", "cdn.tailwindcss.com", "fonts.googleapis.com", "fonts.gstatic.com"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VER).then((c) => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== VER && k !== IMG).map((k) => caches.delete(k)))).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  // Instaladores y descargas grandes: directo a la red, nunca a caché
  if (/\.(apk|aab|exe|msix|msi|zip)$/i.test(url.pathname) || req.headers.has("range")) return;

  // Portadas: se guardan para que el historial se vea también sin conexión (máx. 120)
  if (IMG_HOSTS.includes(url.hostname)) {
    e.respondWith(
      caches.open(IMG).then((c) => c.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res && (res.ok || res.type === "opaque")) { c.put(req, res.clone()); c.keys().then((ks) => { if (ks.length > 120) c.delete(ks[0]); }); }
        return res;
      }).catch(() => hit)))
    );
    return;
  }

  // Abrir la app (incluye enlaces ?sala=CODIGO): red primero, y sin conexión la última versión guardada
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(req).then((res) => { const cp = res.clone(); caches.open(VER).then((c) => c.put("/", cp)); return res; })
        .catch(() => caches.match("/"))
    );
    return;
  }

  // Archivos propios y librerías: se sirven de caché y se actualizan por detrás
  if (url.origin === location.origin || CDN.includes(url.hostname)) {
    e.respondWith(
      caches.open(VER).then((c) => c.match(req).then((hit) => {
        const net = fetch(req).then((res) => { if (res && (res.ok || res.type === "opaque")) c.put(req, res.clone()); return res; }).catch(() => hit);
        return hit || net;
      }))
    );
  }
});
