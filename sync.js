// Signature BL : stockage dans l'appareil + synchronisation avec la feuille Google (Apps Script).
// Chaque saisie est gardée dans l'appareil puis envoyée à la feuille dès qu'il y a du réseau.
// Les fichiers (scans, signatures, PDF de preuve) partent dans le dossier « Signatures BL » du Drive.
(function () {
  const P = "signaturebl-";
  const LS = k => { try { return localStorage.getItem(P + k); } catch (_) { return null; } };
  const LSset = (k, v) => { try { v == null || v === "" ? localStorage.removeItem(P + k) : localStorage.setItem(P + k, v); } catch (_) {} };

  // Lien de réglage possible : …/signature-bl/#synchro=ADRESSE_EXEC&code=CODE
  try {
    const h = new URLSearchParams(location.hash.slice(1));
    if (h.get("synchro")) LSset("url", h.get("synchro"));
    if (h.get("code")) LSset("cle", h.get("code"));
    if (h.get("synchro") || h.get("code")) history.replaceState(null, "", location.pathname + location.search);
  } catch (_) {}

  let device = LS("appareil");
  if (!device) { device = "app-" + Math.random().toString(36).slice(2, 10); LSset("appareil", device); }
  const url = () => LS("url") || window.SYNC_URL || "";
  const cle = () => LS("cle") || "";

  // ---------- IndexedDB ----------
  let dbp = null;
  const idb = () => dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open("signature-bl", 1);
    r.onupgradeneeded = () => { const d = r.result; for (const s of ["docs", "meta", "blobs"]) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
  const run = async (store, mode, fn) => { const d = await idb(); return new Promise((res, rej) => { const t = d.transaction(store, mode); const out = fn(t.objectStore(store)); t.oncomplete = () => res(out && "result" in out ? out.result : out); t.onerror = () => rej(t.error); t.onabort = () => rej(t.error); }); };
  const getAll = store => run(store, "readonly", s => { const out = []; const c = s.openCursor(); c.onsuccess = () => { const k = c.result; if (k) { out.push([k.key, k.value]); k.continue(); } }; return out; });

  const COL = "livraisons";
  let docs = {}, seq = 0, outbox = [], fichiers = [];
  const subs = [];
  let loaded = null;
  const load = () => loaded || (loaded = (async () => {
    try {
      for (const [k, v] of await getAll("docs")) docs[k] = v;
      for (const [k, v] of await getAll("meta")) { if (k === "seq") seq = v; if (k === "outbox") outbox = v || []; if (k === "fichiers") fichiers = v || []; }
    } catch (e) { console.warn("Stockage indisponible", e); }
  })());
  const saveMeta = () => run("meta", "readwrite", s => { s.put(seq, "seq"); s.put(outbox, "outbox"); s.put(fichiers, "fichiers"); });
  const emit = () => subs.forEach(cb => { try { cb(); } catch (e) { console.error(e); } });

  // ---------- état ----------
  let etat = "attente", derniereErreur = "", enCours = null, relance = false;
  function statut() {
    return { online: navigator.onLine, configure: !!(url() && cle()), url: url(), cle: cle(), etat, erreur: derniereErreur,
      enAttente: outbox.length, fichiers: fichiers.length, enCours: !!enCours };
  }

  // ---------- échanges avec la feuille ----------
  async function appel(corps) {
    const r = await fetch(url(), { method: "POST", body: JSON.stringify(Object.assign({ cle: cle(), device }, corps)) });
    const j = await r.json();
    if (!j.ok) throw Object.assign(new Error(j.erreur || "refus"), { code: j.erreur });
    return j;
  }
  const b64 = blob => new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(String(fr.result).split(",")[1] || ""); fr.onerror = () => rej(fr.error); fr.readAsDataURL(blob); });

  async function envoyerFichiers() {
    while (fichiers.length) {
      const f = fichiers[0];
      const blob = await getBlob(f.key);
      if (blob) {
        const j = await appel({ fichier: { nom: f.nom, type: f.type || blob.type, dossier: f.dossier, base64: await b64(blob) } });
        const d = docs[f.docId];
        if (d) { d[f.champ + "Id"] = j.id; d[f.champ + "Url"] = j.url; await poser(f.docId, d, true); }
      }
      fichiers.shift(); await saveMeta(); emit();
    }
  }
  async function envoyer() {
    while (outbox.length) {
      const lot = outbox.slice(0, 50);
      await appel({ ops: lot });
      outbox = outbox.slice(lot.length); await saveMeta(); emit();
    }
  }
  async function recevoir() {
    const r = await fetch(url() + (url().includes("?") ? "&" : "?") + "cle=" + encodeURIComponent(cle()) + "&depuis=" + seq);
    const j = await r.json();
    if (!j.ok) throw Object.assign(new Error(j.erreur || "refus"), { code: j.erreur });
    const enAttente = new Set(outbox.map(o => o.id));
    let change = false;
    if (j.docs.length) await run("docs", "readwrite", s => {
      for (const d of j.docs) {
        if (d.col !== COL || enAttente.has(d.id)) continue;   // une saisie pas encore envoyée garde la main
        if (d.deleted) { delete docs[d.id]; s.delete(d.id); } else { docs[d.id] = d.data; s.put(d.data, d.id); }
        change = true;
      }
    });
    seq = j.seq; await saveMeta();
    if (change) emit();
  }
  // Scans des BL importés sur un autre appareil : on les garde ici pour pouvoir faire signer sans réseau.
  async function rapatrierScans() {
    const ids = [];
    for (const d of Object.values(docs)) {
      if (d.statut === "signe") continue;
      const ord = Array.isArray(d.pageOrder) && d.pageOrder.length ? d.pageOrder : ["0"];
      for (const u of ord) {
        const id = u === "0" ? d.scanId : d["p_" + u + "Id"], key = u === "0" ? d.scanKey : "scan-" + u;
        if (id) ids.push({ id, key });
      }
    }
    let n = 0;
    for (const x of ids) {
      if (n >= 30) break;
      if ((x.key && await hasBlob(x.key)) || await hasBlob("drive-" + x.id)) continue;
      n++;
      const r = await fetch(url() + (url().includes("?") ? "&" : "?") + "cle=" + encodeURIComponent(cle()) + "&fichier=" + encodeURIComponent(x.id));
      const j = await r.json();
      if (!j.ok) continue;
      const bin = atob(j.base64), u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      await putBlob("drive-" + x.id, new Blob([u8], { type: j.type || "image/jpeg" }));
      emit();
    }
  }

  async function synchro() {
    if (enCours) { relance = true; return enCours; }
    enCours = (async () => {
      await load();
      try {
        if (!url() || !cle()) { etat = "local"; return; }
        if (!navigator.onLine) { etat = "horsligne"; return; }
        emit();
        await envoyerFichiers(); await envoyer(); await recevoir();
        etat = "ok"; derniereErreur = "";
        rapatrierScans().catch(e => console.warn("Scans", e)).finally(emit);
      } catch (e) {
        etat = "erreur"; derniereErreur = (e && (e.code || e.message)) || "erreur";
        console.warn("Synchro", e);
      }
    })();
    try { await enCours; } finally { enCours = null; emit(); }
    if (relance) { relance = false; return synchro(); }
  }
  addEventListener("online", () => synchro()); addEventListener("offline", emit);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) synchro(); });
  setInterval(() => { if (!document.hidden) synchro(); }, 20000);

  // ---------- écriture locale ----------
  async function poser(id, data, interne) {
    await load();
    docs[id] = JSON.parse(JSON.stringify(data));
    await run("docs", "readwrite", s => s.put(docs[id], id));
    outbox = outbox.filter(o => o.id !== id); outbox.push({ col: COL, id, deleted: false, data: docs[id] });
    await saveMeta();
    if (!interne) { emit(); clearTimeout(poser.t); poser.t = setTimeout(synchro, 400); }
  }
  async function supprimer(id) {
    await load();
    delete docs[id];
    await run("docs", "readwrite", s => s.delete(id));
    outbox = outbox.filter(o => o.id !== id); outbox.push({ col: COL, id, deleted: true, data: null });
    fichiers = fichiers.filter(f => f.docId !== id);
    await saveMeta(); emit(); setTimeout(synchro, 400);
  }
  async function putBlob(key, blob) { const data = await blob.arrayBuffer(); await run("blobs", "readwrite", s => s.put({ type: blob.type, data }, key)); }
  async function getBlob(key) { if (!key) return null; const v = await run("blobs", "readonly", s => s.get(key)); return v ? new Blob([v.data], { type: v.type }) : null; }
  async function hasBlob(key) { if (!key) return false; const v = await run("blobs", "readonly", s => s.getKey(key)); return v !== undefined; }
  async function envoyerFichier(f) { await load(); fichiers = fichiers.filter(x => !(x.docId === f.docId && x.champ === f.champ)); fichiers.push(f); await saveMeta(); emit(); }

  function reglages(u, c) { LSset("url", (u || "").trim()); LSset("cle", (c || "").trim()); etat = "attente"; return synchro(); }
  async function testerCle(u, c) {
    const r = await fetch(u + (u.includes("?") ? "&" : "?") + "cle=" + encodeURIComponent(c) + "&depuis=999999999");
    const j = await r.json(); return !!j.ok;
  }

  window.Store = {
    load, synchro, statut, reglages, testerCle, device,
    tout: () => Object.entries(docs).map(([id, d]) => Object.assign({}, d, { id })),
    get: id => docs[id] ? Object.assign({}, docs[id], { id }) : null,
    poser: (id, d) => poser(id, d), supprimer, putBlob, getBlob, hasBlob, envoyerFichier,
    onChange: cb => subs.push(cb),
  };
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(e => console.warn("Service worker", e));
})();
