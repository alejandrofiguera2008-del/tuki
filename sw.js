// Tuki · service worker. Sube la versión para forzar actualización.
const V = "tuki-v1", SHELL = ["/", "/index.html", "/manifest.webmanifest", "/icon-192.png", "/icon-512.png"];
const CDN = ["cdn.jsdelivr.net", "cdn.tailwindcss.com", "fonts.googleapis.com", "fonts.gstatic.com"];
self.addEventListener("install", e => { e.waitUntil(caches.open(V).then(c => Promise.all(SHELL.map(u => c.add(u).catch(() => {})))).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== V).map(x => caches.delete(x)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", e => {
  const r = e.request; if (r.method !== "GET") return;
  const u = new URL(r.url), same = u.origin === self.location.origin;
  if (!same && !CDN.includes(u.hostname)) return; // Supabase, YouTube y APIs siempre van directo a la red
  if (r.mode === "navigate") { // la app abre aunque no haya internet
    e.respondWith(fetch(r).then(res => { const c = res.clone(); caches.open(V).then(x => x.put("/index.html", c)); return res; }).catch(() => caches.match("/index.html").then(m => m || caches.match("/"))));
    return;
  }
  e.respondWith(caches.open(V).then(c => c.match(r).then(hit => {
    const net = fetch(r).then(res => { if (res && (res.ok || res.type === "opaque")) c.put(r, res.clone()); return res; }).catch(() => hit);
    return hit || net;
  })));
});
