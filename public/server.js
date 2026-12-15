// Servidor de Tuki: sirve la página, esconde la clave de YouTube y recibe los mensajes de soporte.
// Variables de entorno (Railway → Variables):
//   YOUTUBE_API_KEY  clave de YouTube Data API v3
//   RESEND_API_KEY   clave de resend.com (para enviarte los mensajes por correo)
//   FEEDBACK_TO      tu Gmail, donde quieres recibirlos
//   FEEDBACK_FROM    (opcional) remitente; por defecto "Tuki Soporte <onboarding@resend.dev>"
const express = require("express");
const path = require("path");

const app = express();
app.set("trust proxy", 1); // Railway está detrás de un proxy: así se ve la IP real
app.disable("x-powered-by");

const PORT = process.env.PORT || 3000;
const YT_KEY = process.env.YOUTUBE_API_KEY || "";
const RESEND_KEY = process.env.RESEND_API_KEY || "";
const FEEDBACK_TO = process.env.FEEDBACK_TO || "";
const FEEDBACK_FROM = process.env.FEEDBACK_FROM || "Tuki Soporte <onboarding@resend.dev>";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TYPES = { idea: "Idea", opinion: "Opinión", queja: "Queja", tecnico: "Problema técnico" };

// ---- límite de peticiones por IP (en memoria, sin dependencias) ----
function limiter(max, windowMs) {
  const hits = new Map();
  setInterval(() => { const t = Date.now(); for (const [k, v] of hits) if (v.reset < t) hits.delete(k); }, windowMs).unref();
  return (req, res, next) => {
    const now = Date.now(), k = req.ip;
    let h = hits.get(k);
    if (!h || h.reset < now) { h = { n: 0, reset: now + windowMs }; hits.set(k, h); }
    if (++h.n > max) { res.set("Retry-After", Math.ceil((h.reset - now) / 1000)); return res.status(429).json({ ok: false, error: "rate" }); }
    next();
  };
}

// ---- CORS solo para /api (para que funcione también desde el APK/instalador) ----
app.use("/api", (req, res, next) => {
  res.set({ "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET,POST,OPTIONS", "Access-Control-Allow-Headers": "Content-Type" });
  if (req.method === "OPTIONS") return res.sendStatus(204);
  next();
});
app.use(express.json({ limit: "10kb" }));

// ---- YouTube (la clave nunca sale del servidor) ----
const cache = new Map(); // clave -> { t, data }
const CACHE_MS = 60 * 60 * 1000, CACHE_MAX = 500;
async function ytCached(key, url) {
  const c = cache.get(key);
  if (c && Date.now() - c.t < CACHE_MS) return { status: 200, data: c.data };
  const r = await fetch(url);
  const data = await r.json().catch(() => ({}));
  if (r.ok) {
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
    cache.set(key, { t: Date.now(), data });
  } else console.error("YouTube API:", r.status, JSON.stringify(data.error && data.error.errors || data).slice(0, 300));
  return { status: r.ok ? 200 : 502, data: r.ok ? data : { items: [] } };
}
const ytLimit = limiter(40, 60 * 1000);

app.get("/api/yt/search", ytLimit, async (req, res) => {
  if (!YT_KEY) return res.status(503).json({ items: [] });
  const q = String(req.query.q || "").trim().slice(0, 100);
  if (!q) return res.json({ items: [] });
  try {
    const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoEmbeddable=true&videoCategoryId=10&maxResults=8&q=${encodeURIComponent(q)}&key=${YT_KEY}`;
    const { status, data } = await ytCached("s:" + q.toLowerCase(), url);
    res.status(status).json(data);
  } catch (e) { console.error("yt search", e.message); res.status(502).json({ items: [] }); }
});

app.get("/api/yt/videos", ytLimit, async (req, res) => {
  if (!YT_KEY) return res.status(503).json({ items: [] });
  const id = String(req.query.id || "");
  if (!/^[\w-]{11}(,[\w-]{11}){0,7}$/.test(id)) return res.status(400).json({ items: [] });
  try {
    const url = `https://www.googleapis.com/youtube/v3/videos?part=contentDetails&id=${id}&key=${YT_KEY}`;
    const { status, data } = await ytCached("v:" + id, url);
    res.status(status).json(data);
  } catch (e) { console.error("yt videos", e.message); res.status(502).json({ items: [] }); }
});

// ---- Soporte: opiniones, quejas, ideas -> tu Gmail (vía Resend) ----
let dayCount = 0, dayReset = Date.now() + 864e5;
app.post("/api/feedback", limiter(3, 10 * 60 * 1000), async (req, res) => {
  const b = req.body || {};
  if (b.hp) return res.json({ ok: true }); // campo trampa lleno = bot: se ignora en silencio
  const type = TYPES[b.type] ? b.type : "idea";
  const message = String(b.message || "").trim();
  const email = String(b.email || "").trim().slice(0, 200);
  const user = String(b.user || "Sin sesión").replace(/[\r\n]+/g, " ").slice(0, 80);
  const version = String(b.version || "").replace(/[\r\n]+/g, " ").slice(0, 20);
  if (message.length < 10 || message.length > 2000) return res.status(400).json({ ok: false, error: "Mensaje inválido" });
  if (email && !EMAIL_RE.test(email)) return res.status(400).json({ ok: false, error: "Correo inválido" });
  if (!RESEND_KEY || !FEEDBACK_TO) { console.error("Faltan RESEND_API_KEY o FEEDBACK_TO"); return res.status(503).json({ ok: false, error: "Soporte no configurado" }); }
  if (Date.now() > dayReset) { dayCount = 0; dayReset = Date.now() + 864e5; }
  if (++dayCount > 100) return res.status(429).json({ ok: false, error: "rate" }); // tope diario global anti-spam
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${RESEND_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: FEEDBACK_FROM, to: [FEEDBACK_TO], ...(email ? { reply_to: email } : {}),
        subject: `[tuki] ${TYPES[type]}`,
        text: `Tipo: ${TYPES[type]}\nUsuario: ${user}\nCorreo para responder: ${email || "(no dejó)"}\nVersión: ${version}\n\n${message}\n`
      })
    });
    if (!r.ok) { console.error("Resend:", r.status, await r.text()); return res.status(502).json({ ok: false, error: "No se pudo enviar el correo" }); }
    res.json({ ok: true });
  } catch (e) { console.error("feedback", e.message); res.status(502).json({ ok: false, error: "No se pudo enviar el correo" }); }
});

app.get("/health", (req, res) => res.send("ok"));

// ---- Archivos de la página (sin exponer el código del servidor ni secretos) ----
app.use((req, res, next) => {
  if (/^\/(server\.js|package(-lock)?\.json|node_modules|\.|readme)/i.test(req.path)) return res.sendStatus(404);
  next();
});
app.use(express.static(__dirname, { dotfiles: "deny", index: "index.html" }));
app.use((req, res) => res.status(404).sendFile(path.join(__dirname, "index.html")));

app.listen(PORT, () => console.log("Tuki escuchando en el puerto " + PORT));
