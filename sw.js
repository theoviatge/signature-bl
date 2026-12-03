// Garde l'appli dans l'appareil pour l'ouvrir sans connexion (lecture des BL comprise).
// Les échanges avec la feuille Google ne passent pas par ce cache.
const CACHE = "signature-bl-v2";
const FILES = ["./", "index.html", "app.js", "sync.js", "config.js", "manifest.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png",
  "jspdf.umd.min.js", "pdf.min.js", "pdf.worker.min.js",
  "ocr/tesseract.min.js", "ocr/worker.min.js", "ocr/tesseract-core-lstm.wasm.js", "ocr/tesseract-core-simd-lstm.wasm.js", "ocr/fra.traineddata.gz"];

self.addEventListener("install", e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener("activate", e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });

self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  const same = url.origin === location.origin, fonts = /^fonts\.(googleapis|gstatic)\.com$/.test(url.hostname);
  if (e.request.method !== "GET" || !(same || fonts)) return;
  // Pages et code de l'appli : la version en ligne d'abord (mises à jour visibles tout de suite), le cache sans réseau.
  const code = same && (e.request.mode === "navigate" || /\/(index\.html|app\.js|sync\.js|config\.js)?$/.test(url.pathname));
  if (code) {
    e.respondWith(caches.open(CACHE).then(async c => {
      const cle = e.request.mode === "navigate" ? "index.html" : e.request;
      try {
        const r = await Promise.race([fetch(e.request, { cache: "no-store" }), new Promise((_, rej) => setTimeout(() => rej(new Error("lent")), 4000))]);
        if (r && r.ok) { c.put(cle, r.clone()); return r; }
      } catch (_) {}
      return (await c.match(cle, { ignoreSearch: true })) || (await c.match("index.html")) || new Response("Hors ligne", { status: 504 });
    }));
    return;
  }
  e.respondWith(caches.open(CACHE).then(async c => {
    const hit = await c.match(e.request, { ignoreSearch: true });
    if (hit) return hit;
    const r = await fetch(e.request).catch(() => null);
    if (r && (r.ok || r.type === "opaque")) c.put(e.request, r.clone());
    return r || new Response("", { status: 504 });
  }));
});
