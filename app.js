// Signature BL : importer les BL, les faire signer sur le téléphone (avec ou sans réseau), garder les preuves.
(() => {
  const $ = id => document.getElementById(id);
  const el = (tag, props = {}, kids = []) => { const n = document.createElement(tag); for (const [k, v] of Object.entries(props)) { if (k === "class") n.className = v; else if (k === "text") n.textContent = v; else n.setAttribute(k, v); } for (const c of [].concat(kids)) if (c) n.append(c); return n; };
  let toastT; const toast = msg => { const t = $("toast"); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 2800); };
  const setStatus = (box, kind, msg, spin) => { box.hidden = !msg; box.className = "status" + (kind ? " " + kind : ""); box.replaceChildren(); if (spin) box.append(el("span", { class: "spin" })); box.append(el("span", { text: msg || "" })); };
  const fmtDate = iso => new Date(iso).toLocaleString("fr-FR", { weekday: "short", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
  const fmtTime = iso => new Date(iso).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  const fmtDay = iso => new Date(iso).toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const newId = () => "bl-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  const fileSafe = t => String(t || "").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^A-Za-z0-9-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
  const pad2 = n => String(n).padStart(2, "0");

  // ---------- navigation ----------
  const VIEWS = ["asigner", "importer", "verifier", "signer", "fait", "signes", "detail"];
  let vue = "asigner";
  function go(v) {
    vue = v;
    VIEWS.forEach(x => $("v-" + x).hidden = x !== v);
    const onglet = { verifier: "asigner", signer: "asigner", fait: "asigner", detail: "signes" }[v] || v;
    ["asigner", "importer", "signes"].forEach(x => $("tab-" + x).setAttribute("aria-current", String(x === onglet)));
    window.scrollTo(0, 0);
    if (v === "signer") requestAnimationFrame(sizePad);
    render();
  }
  $("tab-asigner").onclick = () => go("asigner");
  $("tab-importer").onclick = () => go("importer");
  $("tab-signes").onclick = () => go("signes");
  $("detail-back").onclick = () => go("signes");

  // ---------- état de la synchro ----------
  function majConn() {
    const s = Store.statut(), box = $("conn"), n = s.enAttente + s.fichiers;
    const att = n ? ` · ${n} envoi${n > 1 ? "s" : ""} en attente` : "";
    let txt, cls = "conn";
    if (!s.configure) { txt = "Pas encore relié à la feuille Google · tout reste sur cet appareil"; cls += " off"; }
    else if (!s.online) { txt = "Sans réseau" + (att || " · tout est gardé sur l'appareil"); cls += " off"; }
    else if (s.etat === "erreur") { txt = (s.erreur === "cle" ? "Code d'accès refusé" : "Feuille injoignable") + att; cls += " err"; }
    else if (s.enCours || n) { txt = "Envoi en cours" + att; cls += " off"; }
    else txt = "Synchronisé avec le Drive";
    box.className = cls; $("conn-text").textContent = txt;
  }
  $("conn-sync").onclick = () => { if (!Store.statut().configure) { go("signes"); $("reglages").open = true; $("r-url").focus(); } else Store.synchro(); };

  // ---------- images ----------
  function loadImage(src) { return new Promise((res, rej) => { const img = new Image(); img.onload = () => res(img); img.onerror = rej; img.src = src; }); }
  function canvasFrom(img, maxSide) {
    const w = img.naturalWidth || img.width, h = img.naturalHeight || img.height;
    const s = Math.min(1, maxSide / Math.max(w, h));
    const c = document.createElement("canvas"); c.width = Math.round(w * s); c.height = Math.round(h * s);
    const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    return c;
  }
  const toBlob = (c, type, q) => new Promise(r => c.toBlob(r, type, q));
  const urls = new Map();
  const blobUrl = (key, blob) => { if (!urls.has(key)) urls.set(key, URL.createObjectURL(blob)); return urls.get(key); };
  async function scanBlob(d) {
    if (d.scanKey) { const b = await Store.getBlob(d.scanKey); if (b) return { key: d.scanKey, blob: b }; }
    if (d.scanId) { const b = await Store.getBlob("drive-" + d.scanId); if (b) return { key: "drive-" + d.scanId, blob: b }; }
    return null;
  }

  // ---------- lecture du texte (sans Claude) ----------
  let ocrWorker = null;
  async function ocr(canvas, onProgress) {
    if (!window.Tesseract) await new Promise((res, rej) => { const s = document.createElement("script"); s.src = "ocr/tesseract.min.js"; s.onload = res; s.onerror = rej; document.head.append(s); });
    if (!ocrWorker) {
      ocrWorker = await Tesseract.createWorker("fra", 1, {
        workerPath: new URL("ocr/worker.min.js", location.href).href,
        corePath: new URL("ocr/", location.href).href,
        langPath: new URL("ocr", location.href).href,
        gzip: true, workerBlobURL: false, cacheMethod: "none",
        logger: m => { if (onProgress && m.status === "recognizing text") onProgress(m.progress); },
      });
    }
    await ocrWorker.setParameters({ tessedit_pageseg_mode: "6" });
    const { data } = await ocrWorker.recognize(canvas);
    const texte = data.text || "";
    // Modèle « SCEA du Lacas » : le client est dans le cadre en haut à droite, on le relit à part.
    let cadreClient = "";
    if (/Livraison\s*N/i.test(texte)) {
      const W = canvas.width, H = canvas.height;
      try { cadreClient = (await ocrWorker.recognize(canvas, { rectangle: { left: Math.round(W * 0.40), top: Math.round(H * 0.165), width: Math.round(W * 0.58), height: Math.round(H * 0.17) } })).data.text || ""; } catch (_) {}
    }
    return { texte, cadreClient };
  }
  const nombreFr = s => String(s).replace(/\s/g, "");
  // BL de la SCEA du Lacas (Livraison N° … du …, tableau Article / Libellé / N° Lot / Quantité / Unité / Nombre)
  function lireLacas(texte, cadre) {
    const t = texte.replace(/(\d)\s(\d\/)/g, "$1$2").replace(/(\/\d)\s(\d)/g, "$1$2");
    const m = t.match(/Livraison\s*N\S*\s*(\d{6,})\s*du\s*(\d{1,2})\/(\d{1,2})\/(\d{2,4})/i);
    if (!m) return null;
    const out = { client: "", numeroBL: m[1], dateBL: pad2(m[2]) + "/" + pad2(m[3]) + "/" + (m[4].length === 2 ? "20" + m[4] : m[4]), adresse: "", articles: "", codeClient: "", totalTTC: "" };
    let lc = String(cadre || "").split(/\r?\n/).map(l => l.replace(/\s+/g, " ").trim())
      .filter(l => l && (l.match(/[A-Za-zÀ-ÿ]/g) || []).length >= 4 && (l.match(/[A-Za-zÀ-ÿ]/g) || []).length / l.replace(/\s/g, "").length > 0.5)
      .filter(l => /[A-Za-zÀ-ÿ]{3,}/.test(l) && !/^(n[°o]|siret|tva|t[ée]l|fax)/i.test(l));
    if (!lc.length) {
      // Photo prise de travers : le client est entre la ligne « Téléphone / Fax » et « Livraison N° »
      const L = t.split(/\r?\n/).map(l => l.trim()), i0 = L.findIndex(l => /fax|t[ée]l[ée]phone/i.test(l)), i1 = L.findIndex(l => /Livraison\s*N/i.test(l));
      if (i0 >= 0 && i1 > i0) L.slice(i0 + 1, i1).filter(l => /[A-ZÀ-Ÿ]{3,}/.test(l) && !/^(n[°o]|siret|tva)/i.test(l)).forEach(l => lc.push(l));
    }
    if (lc.length) {
      out.client = lc[0];
      const adr = [];
      for (const l of lc.slice(1, 5)) { if (/^page\s*n/i.test(l)) break; adr.push(l); if (/\b\d{5}\b/.test(l)) break; }
      if (!adr.some(l => /\b\d{5}\b/.test(l))) {
        const cp = t.split(/\r?\n/).map(l => l.trim()).find(l => /^\d{5}\s+[A-ZÀ-Ÿ][A-ZÀ-Ÿ' -]+\S?$/.test(l) && !/^81310\b/.test(l));
        if (cp) adr.push(cp.replace(/[^A-ZÀ-Ÿ0-9' -]+$/, ""));
      }
      out.adresse = adr.join(", ");
    }
    const cc = t.match(/Code\s*client[\s_:.|]*([A-Z0-9]{3,})/); if (cc) out.codeClient = cc[1];
    const tt = t.match(/Total\s*T\.?\s*T\.?\s*C\.?\s*([\d ]+,\d{2})/i); if (tt) out.totalTTC = nombreFr(tt[1]) + " €";
    const lignes = t.split(/\r?\n/);
    const arts = [];
    let dernier = -1;
    for (let i = 0; i < lignes.length; i++) {
      const l = lignes[i].trim();
      const a = l.match(/^\W*([A-Z][A-Z0-9]{3,})\s*[|\]\[!l]?\s*(.+?)\s+[|\[]?(\d{1,5})\s+(?:(\d+[,.]\d+)\s+)?(UN|KG|L|PC|PCE|LT)\b\s+(\d+)[,.]\d+/);
      if (a) {
        const lib = a[2].replace(/[|\]\[]/g, "").trim(), nb = String(Number(a[6]));
        arts.push(a[5] === "KG" && a[4] ? `${lib} : ${a[4]} kg (${nb} pièce${nb > 1 ? "s" : ""}) · lot ${a[3]}` : `${lib} : ${nb} ${a[5] === "UN" ? "u" : a[5].toLowerCase()} · lot ${a[3]}`);
        dernier = i; continue;
      }
      if (dernier === i - 1 && arts.length && /^[A-Za-zÀ-ÿ0-9 ]{2,20}$/.test(l) && !/libell|total|tva/i.test(l)) {
        const k = arts.length - 1; arts[k] = arts[k].replace(" :", " " + l + " :");
      }
    }
    out.articles = arts.join("\n");
    return out;
  }

  // Repère le client, le n° de BL, la date et l'adresse dans le texte d'un BL.
  function lireBL(texte, cadre) {
    const lacas = lireLacas(texte, cadre);
    if (lacas && (lacas.client || lacas.articles)) return lacas;
    const lignes = texte.split(/\r?\n/).map(l => l.replace(/\s+/g, " ").trim()).filter(Boolean);
    const out = { client: "", numeroBL: "", dateBL: "", adresse: "", articles: "" };
    const num = texte.match(/(?:bon\s+de\s+livraison|\bB\.?L\.?)\s*(?:n[°o º]?\s*\.?|num[ée]ro)?\s*[:#]?\s*([A-Z]{0,4}[-\s]?\d[\w\-\/]{1,20})/i)
      || texte.match(/\bN[°º]\s*(?:de\s+)?(?:BL|bon|livraison|document|pi[eè]ce)?\s*[:.]?\s*([A-Z]{0,4}-?\d[\w\-\/]{1,20})/i);
    if (num) out.numeroBL = num[1].replace(/\s+/g, "");
    const dt = texte.match(/\b(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})\b/);
    if (dt) { const y = dt[3].length === 2 ? "20" + dt[3] : dt[3]; out.dateBL = pad2(dt[1]) + "/" + pad2(dt[2]) + "/" + y; }
    const cles = /^(?:client|destinataire|livr[ée]\s+[àa]|adresse\s+de\s+livraison|lieu\s+de\s+livraison|soci[ée]t[ée]|nom)\s*[:\-]?\s*(.*)$/i;
    for (let i = 0; i < lignes.length; i++) {
      const m = lignes[i].match(cles);
      if (!m) continue;
      let nom = m[1].replace(/^(?:n[°o]\s*\S+\s*)/i, "").trim();
      let j = i + 1;
      if (!nom || nom.length < 2 || /^\d+$/.test(nom)) { nom = lignes[j] || ""; j++; }
      if (nom && !/^(code|n[°o]|tel|t[ée]l|siret|tva)\b/i.test(nom)) {
        out.client = nom.replace(/^(?:M\.|Mme|Mr)\s+/i, s => s);
        const adr = [];
        for (let k = j; k < Math.min(lignes.length, j + 4); k++) {
          if (/(t[ée]l|siret|tva|code client|r[ée]f)/i.test(lignes[k])) break;
          adr.push(lignes[k]);
          if (/\b\d{5}\b/.test(lignes[k])) break;
        }
        if (adr.length && adr.some(a => /\b\d{5}\b/.test(a) || /\b(rue|avenue|av\.|chemin|route|place|bd|boulevard|lieu-dit|za|zi|impasse|all[ée]e)\b/i.test(a))) out.adresse = adr.join(", ");
        break;
      }
    }
    // Articles : lignes qui finissent par une quantité
    const exclu = /total|tva|net\b|montant|page|t[ée]l|fax|siret|@|\d{2}[ .]\d{2}[ .]\d{2}[ .]\d{2}/i;
    let arts = [];
    const tete = lignes.findIndex(l => /d[ée]signation|article|produit|libell[ée]|r[ée]f[ée]rence/i.test(l));
    if (tete >= 0) {
      for (let k = tete + 1; k < lignes.length && arts.length < 30; k++) {
        if (/^(total|net|montant|observations?|signature|bon pour)/i.test(lignes[k])) break;
        if (/\d/.test(lignes[k]) && !exclu.test(lignes[k])) arts.push(lignes[k].replace(/(\d)\s*[&|]\s*(u|kg)\b/gi, "$1 $2"));
      }
    }
    if (!arts.length) arts = lignes.filter(l => /^[A-Za-zÀ-ÿ].{3,60}\s\d+(?:[.,]\d+)?\s*\W?\s*(kg|g|u|pce?s?|colis|cartons?|unit[ée]s?)?\s*$/i.test(l) && !exclu.test(l));
    if (arts.length && arts.length <= 30) out.articles = arts.join("\n");
    return out;
  }

  // ---------- import des scans ----------
  let pdfjsPret = null;
  function pdfjs() {
    return pdfjsPret || (pdfjsPret = new Promise((res, rej) => {
      const s = document.createElement("script"); s.src = "pdf.min.js";
      s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = "pdf.worker.min.js"; res(window.pdfjsLib); };
      s.onerror = rej; document.head.append(s);
    }));
  }
  async function pagesDuPdf(file) {
    const lib = await pdfjs();
    const doc = await lib.getDocument({ data: await file.arrayBuffer() }).promise;
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const vp0 = page.getViewport({ scale: 1 });
      const scale = Math.min(3, 2200 / Math.max(vp0.width, vp0.height));
      const vp = page.getViewport({ scale });
      const c = document.createElement("canvas"); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
      await page.render({ canvasContext: g, viewport: vp }).promise;
      let texte = "";
      try {
        const tc = await page.getTextContent();
        let lastY = null;
        for (const it of tc.items) { const y = Math.round(it.transform[5]); if (lastY !== null && Math.abs(y - lastY) > 3) texte += "\n"; else if (texte) texte += " "; texte += it.str; lastY = y; }
      } catch (_) {}
      pages.push({ canvas: c, texte: texte.replace(/[ \t]+/g, " ").trim() });
    }
    return pages;
  }
  // Assemble plusieurs pages en une seule image (BL sur plusieurs pages)
  function empiler(canvases) {
    if (canvases.length === 1) return canvases[0];
    const w = Math.max(...canvases.map(c => c.width)), h = canvases.reduce((s, c) => s + c.height, 0);
    const k = Math.min(1, 6000 / h);
    const c = document.createElement("canvas"); c.width = Math.round(w * k); c.height = Math.round(h * k);
    const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
    let y = 0; for (const p of canvases) { g.drawImage(p, 0, y, p.width * k, p.height * k); y += p.height * k; }
    return c;
  }

  async function creerBL(canvas, texteDeja, source, etape) {
    let texte = texteDeja && texteDeja.length > 40 ? texteDeja : "", cadre = "";
    if (!texte) { try { const r = await ocr(canvas, p => etape(Math.round(p * 100))); texte = r.texte; cadre = r.cadreClient; } catch (e) { console.warn("Lecture", e); } }
    const infos = lireBL(texte, cadre);
    const id = newId();
    const scanKey = "scan-" + id;
    const blob = await toBlob(canvasFrom(canvas, 1800), "image/jpeg", 0.78);
    await Store.putBlob(scanKey, blob);
    const now = new Date();
    const d = Object.assign(infos, { statut: "a_signer", notes: "", texteBL: texte.slice(0, 4000), scanKey, source,
      importeLe: now.toISOString(), importeLeMs: now.getTime(), importeSur: Store.device });
    await Store.poser(id, d);
    await Store.envoyerFichier({ key: scanKey, docId: id, champ: "scan", nom: `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}_${fileSafe(infos.client) || "BL"}_${fileSafe(infos.numeroBL) || id}.jpg`, dossier: "Scans BL", type: "image/jpeg" });
    return Object.assign({ id }, d);
  }

  $("import-input").onchange = async e => {
    const files = Array.from(e.target.files || []); e.target.value = "";
    if (!files.length) return;
    const st = $("import-status"), list = $("import-list");
    const unParPage = $("un-par-page").checked;
    let total = 0;
    for (const [fi, f] of files.entries()) {
      const nomF = files.length > 1 ? ` (${fi + 1}/${files.length})` : "";
      try {
        setStatus(st, "", `Ouverture de ${f.name}${nomF}…`, true);
        let groupes;
        if (/pdf$/i.test(f.type) || /\.pdf$/i.test(f.name)) {
          const pages = await pagesDuPdf(f);
          groupes = unParPage ? pages.map(p => ({ canvas: p.canvas, texte: p.texte })) : [{ canvas: empiler(pages.map(p => p.canvas)), texte: pages.map(p => p.texte).join("\n") }];
        } else {
          const u = URL.createObjectURL(f); const img = await loadImage(u); URL.revokeObjectURL(u);
          groupes = [{ canvas: canvasFrom(img, 2400), texte: "" }];
        }
        for (const [gi, g] of groupes.entries()) {
          const lab = groupes.length > 1 ? ` · BL ${gi + 1}/${groupes.length}` : "";
          setStatus(st, "", `Lecture de ${f.name}${nomF}${lab}…`, true);
          const d = await creerBL(g.canvas, g.texte, f.name, p => setStatus(st, "", `Lecture de ${f.name}${nomF}${lab} : ${p} %`, true));
          total++;
          const it = el("button", { class: "imp-item", type: "button" }, [
            el("div", {}, [el("div", { class: "t", text: d.client || "Client non trouvé : à compléter" }), el("div", { class: "s", text: [d.numeroBL, d.dateBL, f.name].filter(Boolean).join(" · ") })]),
            el("span", { class: d.client ? "chip todo" : "chip wait", text: d.client ? "À signer" : "À vérifier" })]);
          it.onclick = () => ouvrirVerif(d.id);
          list.prepend(it);
        }
      } catch (err) {
        console.error(err);
        list.prepend(el("div", { class: "status err", text: `${f.name} : impossible de lire ce fichier.` }));
      }
    }
    setStatus(st, "ok", `${total} BL importé${total > 1 ? "s" : ""}. Touche un BL pour vérifier ce qui a été lu.`);
  };

  // ---------- photo sur place ----------
  $("photo-input").onchange = async e => {
    const f = e.target.files && e.target.files[0]; e.target.value = "";
    if (!f) return;
    const u = URL.createObjectURL(f);
    try {
      const img = await loadImage(u);
      const c = canvasFrom(img, 2400);
      cur = { id: null, nouveau: true, canvas: c };
      remplirVerif({ client: "", numeroBL: "", dateBL: "", adresse: "", articles: "", notes: "", codeClient: "", totalTTC: "" }, c.toDataURL("image/jpeg", 0.7));
      go("verifier");
      setStatus($("ver-status"), "", "Lecture du BL…", true);
      const d = await creerBL(c, "", "photo", p => setStatus($("ver-status"), "", `Lecture du BL : ${p} %`, true));
      cur = { id: d.id };
      remplirVerif(d, null, true);
      setStatus($("ver-status"), d.client ? "ok" : "", d.client ? "BL lu. Vérifie les infos ci-dessous." : "Je n'ai pas trouvé le nom du client. Ajoute-le à la main.");
    } catch (err) { console.error(err); toast("Impossible d'ouvrir cette photo."); }
    finally { URL.revokeObjectURL(u); }
  };

  // ---------- vérifier ----------
  let cur = null;   // { id }
  function remplirVerif(d, imgSrc, garderChamps) {
    const set = (id, v) => { if (!garderChamps || !$(id).value) $(id).value = v || ""; };
    set("f-code", d.codeClient); set("f-ttc", d.totalTTC);
    set("f-client", d.client); set("f-num", d.numeroBL); set("f-date", d.dateBL); set("f-adresse", d.adresse); set("f-articles", d.articles); set("f-notes", d.notes);
    $("ver-texte").textContent = d.texteBL || ""; $("ver-texte-box").hidden = !d.texteBL;
    if (imgSrc) { $("ver-scan").src = imgSrc; $("ver-scan").hidden = false; }
    $("ver-del").hidden = !cur || !cur.id; $("ver-del-box").hidden = true;
  }
  async function ouvrirVerif(id) {
    const d = Store.get(id); if (!d) return;
    cur = { id };
    setStatus($("ver-status"), "", "");
    $("ver-scan").hidden = true;
    remplirVerif(d);
    go("verifier");
    const sb = await scanBlob(d);
    if (sb) { $("ver-scan").src = blobUrl(sb.key, sb.blob); $("ver-scan").hidden = false; }
    else if (d.scanId) setStatus($("ver-status"), "", "Le scan arrivera sur ce téléphone à la prochaine synchro avec du réseau. Tu peux quand même faire signer.");
  }
  function champs() {
    return { client: $("f-client").value.trim(), numeroBL: $("f-num").value.trim(), dateBL: $("f-date").value.trim(),
      adresse: $("f-adresse").value.trim(), articles: $("f-articles").value.trim(), notes: $("f-notes").value.trim(),
      codeClient: $("f-code").value.trim(), totalTTC: $("f-ttc").value.trim() };
  }
  async function enregistrerVerif() {
    if (!cur || !cur.id) return null;
    const d = Store.get(cur.id); if (!d) return null;
    const n = Object.assign(d, champs()); delete n.id;
    await Store.poser(cur.id, n);
    return n;
  }
  $("ver-save").onclick = async () => { if (await enregistrerVerif()) { toast("BL enregistré"); go("asigner"); } };
  $("ver-sign").onclick = async () => {
    if (!cur || !cur.id) { toast("Attends la fin de la lecture du BL."); return; }
    const d = await enregistrerVerif(); if (!d) return;
    $("sign-client").textContent = d.client || "Client non renseigné";
    $("sign-meta").textContent = [d.numeroBL, d.dateBL || new Date().toLocaleDateString("fr-FR")].filter(Boolean).join(" · ");
    $("f-signer").value = ""; clearPad(); setStatus($("sign-status"), "", "");
    go("signer");
  };
  $("ver-back").onclick = () => go("asigner");
  $("ver-del").onclick = () => { $("ver-del-box").hidden = false; $("ver-del").hidden = true; };
  $("ver-del-no").onclick = () => { $("ver-del-box").hidden = true; $("ver-del").hidden = false; };
  $("ver-del-yes").onclick = async () => { if (cur && cur.id) { await Store.supprimer(cur.id); toast("BL supprimé"); } go("asigner"); };
  $("sign-back").onclick = () => go("verifier");

  // ---------- pavé de signature ----------
  const pad = $("pad"), ctx = pad.getContext("2d");
  let strokes = [], trait = null, padW = 0, padH = 0;
  function sizePad() {
    const r = pad.getBoundingClientRect(); if (!r.width) return;
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    if (padW && r.width !== padW) { const sx = r.width / padW, sy = r.height / padH; strokes.forEach(s => s.pts.forEach(p => { p.x *= sx; p.y *= sy; })); }
    padW = r.width; padH = r.height;
    pad.width = Math.round(r.width * dpr); pad.height = Math.round(r.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); redraw();
  }
  function drawStroke(c, s, k = 1) {
    c.strokeStyle = "#1d3f9e"; c.fillStyle = "#1d3f9e"; c.lineCap = "round"; c.lineJoin = "round";
    const pts = s.pts; if (!pts.length) return;
    if (pts.length === 1) { c.beginPath(); c.arc(pts[0].x * k, pts[0].y * k, 1.6 * k, 0, Math.PI * 2); c.fill(); return; }
    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1], b = pts[i];
      c.lineWidth = Math.max(1.4, Math.min(3.4, 3.6 - (b.v || 0) * 0.9)) * k;
      c.beginPath(); c.moveTo(a.x * k, a.y * k); c.lineTo(b.x * k, b.y * k); c.stroke();
    }
  }
  function redraw() { ctx.clearRect(0, 0, padW, padH); strokes.forEach(s => drawStroke(ctx, s)); }
  const pos = e => { const r = pad.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top, t: performance.now() }; };
  pad.addEventListener("pointerdown", e => { e.preventDefault(); pad.setPointerCapture(e.pointerId); trait = { pts: [pos(e)] }; strokes.push(trait); redraw(); });
  pad.addEventListener("pointermove", e => {
    if (!trait) return; e.preventDefault();
    const p = pos(e), last = trait.pts[trait.pts.length - 1];
    const dd = Math.hypot(p.x - last.x, p.y - last.y); if (dd < 0.8) return;
    p.v = dd / Math.max(1, p.t - last.t); trait.pts.push(p); drawStroke(ctx, { pts: [last, p] });
  });
  const fin = () => { if (trait) { trait = null; majSave(); } };
  ["pointerup", "pointercancel", "pointerleave"].forEach(ev => pad.addEventListener(ev, fin));
  const majSave = () => { $("save-sign").disabled = strokes.reduce((n, s) => n + s.pts.length, 0) < 6; };
  function clearPad() { strokes = []; trait = null; if (padW) redraw(); majSave(); }
  $("clear-pad").onclick = clearPad;
  addEventListener("resize", () => { if (vue === "signer") sizePad(); });

  function signatureBlob() {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    strokes.forEach(s => s.pts.forEach(p => { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }));
    const m = 14; x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m); x1 = Math.min(padW, x1 + m); y1 = Math.min(padH, y1 + m);
    const w = x1 - x0, h = y1 - y0, k = Math.min(3, 900 / w);
    const c = document.createElement("canvas"); c.width = Math.round(w * k); c.height = Math.round(h * k);
    const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height);
    g.translate(-x0 * k, -y0 * k); strokes.forEach(s => drawStroke(g, s, k));
    return toBlob(c, "image/png");
  }

  // ---------- PDF de preuve ----------
  const pdfText = t => String(t || "").replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, "-").replace(/…/g, "...").replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, "");
  async function imgData(blob, maxSide) {
    if (!blob) return null;
    const u = URL.createObjectURL(blob);
    try { const img = await loadImage(u); const c = canvasFrom(img, maxSide); return { data: c.toDataURL("image/jpeg", 0.85), w: c.width, h: c.height }; }
    catch (_) { return null; } finally { URL.revokeObjectURL(u); }
  }
  async function construirePdf(d, sigBlob, scan) {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF({ unit: "mm", format: "a4" });
    const W = 210, M = 18, CW = W - 2 * M; let y = M;
    const ink = [29, 63, 158], grey = [91, 104, 120], fg = [22, 32, 44];
    const ensure = h => { if (y + h > 297 - M) { doc.addPage(); y = M; } };
    doc.setFillColor(...ink); doc.rect(0, 0, W, 4, "F");
    doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(...grey);
    doc.text("PREUVE DE LIVRAISON SIGNÉE", M, y + 4); y += 11;
    doc.setFontSize(20); doc.setTextColor(...fg);
    doc.splitTextToSize(pdfText(d.client || "Client non renseigné"), CW).forEach(l => { doc.text(l, M, y); y += 8; });
    y += 2; doc.setDrawColor(213, 219, 227); doc.line(M, y, W - M, y); y += 7;
    const rows = [["Signé le", fmtDate(d.signeLe)], ["Signataire", d.signataire || "Non indiqué"], ["N° de BL", d.numeroBL], ["Date du BL", d.dateBL], ["Code client", d.codeClient], ["Adresse", d.adresse], ["Total TTC", d.totalTTC], ["Remarques", d.notes]].filter(x => x[1]);
    doc.setFontSize(10.5);
    for (const [k, v] of rows) {
      const ls = doc.splitTextToSize(pdfText(v), CW - 38); ensure(ls.length * 5 + 2);
      doc.setFont("helvetica", "normal"); doc.setTextColor(...grey); doc.text(pdfText(k), M, y);
      doc.setFont("helvetica", "bold"); doc.setTextColor(...fg); ls.forEach((l, i) => doc.text(l, M + 38, y + i * 5));
      y += ls.length * 5 + 2.5;
    }
    if (d.articles) {
      y += 3; ensure(12); doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(...grey); doc.text("ARTICLES", M, y); y += 6;
      doc.setFont("helvetica", "normal"); doc.setFontSize(10.5); doc.setTextColor(...fg);
      for (const line of d.articles.split("\n").filter(Boolean)) { const ls = doc.splitTextToSize("- " + pdfText(line), CW); ensure(ls.length * 5); ls.forEach(l => { doc.text(l, M + 2, y); y += 5; }); }
    }
    const sig = await imgData(sigBlob, 1200);
    y += 5; ensure(14); doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(...grey); doc.text("SIGNATURE DU CLIENT", M, y); y += 3;
    if (sig) {
      let w = Math.min(CW, 120), h = w * sig.h / sig.w; if (h > 55) { h = 55; w = h * sig.w / sig.h; }
      ensure(h + 6); doc.setDrawColor(213, 219, 227); doc.roundedRect(M, y, w + 6, h + 6, 2, 2); doc.addImage(sig.data, "JPEG", M + 3, y + 3, w, h); y += h + 10;
    }
    if (d.signataire) { doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setTextColor(...fg); doc.text(pdfText("Nom indiqué : " + d.signataire), M, y); y += 6; }
    doc.setFontSize(8); doc.setTextColor(...grey);
    doc.splitTextToSize(pdfText("Horodatage : " + d.signeLe + (d.fuseau ? " (" + d.fuseau + ")" : "") + (d.horsLigne ? " - signé sans réseau" : "") + " - Réf. " + d.id), CW).forEach(l => { ensure(4); doc.text(l, M, y); y += 4; });
    const ph = await imgData(scan, 1800);
    if (ph) {
      doc.addPage(); y = M;
      doc.setFont("helvetica", "bold"); doc.setFontSize(9); doc.setTextColor(...grey); doc.text("BON DE LIVRAISON REMIS AU CLIENT", M, y); y += 5;
      let w = CW, h = w * ph.h / ph.w; const maxH = 297 - M - y; if (h > maxH) { h = maxH; w = h * ph.w / ph.h; }
      doc.addImage(ph.data, "JPEG", M + (CW - w) / 2, y, w, h);
    }
    const n = doc.getNumberOfPages();
    for (let i = 1; i <= n; i++) { doc.setPage(i); doc.setFontSize(8); doc.setTextColor(...grey); doc.text("Signature BL - page " + i + "/" + n, W - M, 297 - 8, { align: "right" }); }
    return doc.output("blob");
  }
  const nomPdf = d => { const t = new Date(d.signeLe); return `${t.getFullYear()}-${pad2(t.getMonth() + 1)}-${pad2(t.getDate())}_${pad2(t.getHours())}h${pad2(t.getMinutes())}_${fileSafe(d.client) || "client"}${d.numeroBL ? "_" + fileSafe(d.numeroBL) : ""}.pdf`; };
  function telecharger(blob, nom) {
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = nom; document.body.append(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 5000);
  }
  async function pdfDe(d) {
    if (d.pdfKey) { const b = await Store.getBlob(d.pdfKey); if (b) return b; }
    const sig = d.sigKey ? await Store.getBlob(d.sigKey) : null;
    if (!sig) return null;
    const sb = await scanBlob(d);
    return construirePdf(d, sig, sb && sb.blob);
  }

  // ---------- valider la signature ----------
  let dernier = null;
  $("save-sign").onclick = async () => {
    const box = $("sign-status");
    $("save-sign").disabled = true; $("clear-pad").disabled = true;
    setStatus(box, "", "Enregistrement de la preuve…", true);
    try {
      const id = cur.id, d = Store.get(id); delete d.id;
      const now = new Date();
      Object.assign(d, { statut: "signe", signataire: $("f-signer").value.trim(), signeLe: now.toISOString(), signeLeMs: now.getTime(),
        fuseau: Intl.DateTimeFormat().resolvedOptions().timeZone || "", horsLigne: !navigator.onLine, signeSur: Store.device,
        appareil: navigator.userAgent.slice(0, 160) });
      const sig = await signatureBlob();
      d.sigKey = "sig-" + id; await Store.putBlob(d.sigKey, sig);
      const sb = await scanBlob(d);
      const pdf = await construirePdf(Object.assign({ id }, d), sig, sb && sb.blob);
      d.pdfKey = "pdf-" + id; await Store.putBlob(d.pdfKey, pdf);
      await Store.poser(id, d);
      const mois = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}`;
      await Store.envoyerFichier({ key: d.sigKey, docId: id, champ: "signature", nom: nomPdf(d).replace(/\.pdf$/, "_signature.png"), dossier: "Signatures", type: "image/png" });
      await Store.envoyerFichier({ key: d.pdfKey, docId: id, champ: "pdf", nom: nomPdf(d), dossier: "Preuves " + mois, type: "application/pdf" });
      dernier = id;
      setStatus(box, "", "");
      const s = Store.statut();
      $("fait-text").textContent = `Signature enregistrée${d.client ? " pour " + d.client : ""}, le ${fmtDate(d.signeLe)}.` +
        (!s.configure ? "" : s.online ? " Envoi au Drive en cours." : " Elle partira au Drive dès que tu auras du réseau.");
      go("fait");
    } catch (e) {
      console.error(e);
      setStatus(box, "err", "L'enregistrement a échoué. Réessaie.");
      $("save-sign").disabled = false;
    } finally { $("clear-pad").disabled = false; }
  };
  $("fait-next").onclick = () => go("asigner");
  $("fait-pdf").onclick = async () => { const d = Store.get(dernier); const b = d && await pdfDe(d); if (b) telecharger(b, nomPdf(d)); };
  $("fait-voir").onclick = () => ouvrirDetail(dernier);

  // ---------- listes ----------
  $("q1").oninput = render; $("q2").oninput = render;
  const cherche = (d, q) => !q || [d.client, d.codeClient, d.numeroBL, d.signataire, d.adresse, d.notes, d.dateBL].join(" ").toLowerCase().includes(q);
  function vide(titre, texte) {
    const e = el("div", { class: "empty" });
    e.innerHTML = '<svg viewBox="0 0 48 48" fill="none" aria-hidden="true"><rect x="10" y="6" width="28" height="36" rx="4" stroke="currentColor" stroke-width="3"/><path d="M16 16h16M16 23h10" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>';
    e.append(el("strong", { text: titre }), el("span", { text: texte }));
    return e;
  }
  async function vignette(d, holder) {
    const sb = await scanBlob(d);
    if (sb) holder.replaceWith(el("img", { src: blobUrl(sb.key, sb.blob), alt: "" }));
  }
  function render() {
    majConn();
    const tout = Store.tout();
    const aSigner = tout.filter(d => d.statut !== "signe").sort((a, b) => (b.importeLeMs || 0) - (a.importeLeMs || 0));
    $("n-asigner").textContent = aSigner.length ? "(" + aSigner.length + ")" : "";
    if (vue === "asigner") {
      const list = $("list-asigner"); list.replaceChildren();
      const q = $("q1").value.trim().toLowerCase();
      const rows = aSigner.filter(d => cherche(d, q));
      if (!rows.length) list.append(q ? vide("Aucun résultat", "Essaie un autre nom ou numéro.") : vide("Aucun BL à signer", "Importe tes scans depuis l'ordinateur (onglet « Importer »), ou photographie un BL sur place."));
      for (const d of rows) {
        const b = el("button", { class: "item", type: "button" });
        const ph = el("div", { class: "thumb-ph" }); b.append(ph); vignette(d, ph);
        b.append(el("div", {}, [el("div", { class: "t", text: d.client || "Client à compléter" }), el("div", { class: "s", text: [d.numeroBL, d.dateBL, d.adresse].filter(Boolean).join(" · ") })]));
        b.append(el("span", { class: "chip todo", text: "Signer" }));
        b.onclick = () => ouvrirVerif(d.id);
        list.append(b);
      }
    }
    if (vue === "signes") {
      const list = $("list-signes"); list.replaceChildren();
      const q = $("q2").value.trim().toLowerCase();
      const rows = tout.filter(d => d.statut === "signe" && cherche(d, q)).sort((a, b) => (b.signeLeMs || 0) - (a.signeLeMs || 0));
      if (!rows.length) list.append(q ? vide("Aucun résultat", "Essaie un autre nom ou numéro.") : vide("Aucune livraison signée pour l'instant", "Les BL signés apparaîtront ici."));
      let jour = "";
      for (const d of rows) {
        const j = fmtDay(d.signeLe);
        if (j !== jour) { list.append(el("div", { class: "label day", text: j })); jour = j; }
        const b = el("button", { class: "item", type: "button" });
        const ph = el("div", { class: "thumb-ph" }); b.append(ph); vignette(d, ph);
        b.append(el("div", {}, [el("div", { class: "t", text: d.client || "Client non renseigné" }), el("div", { class: "s", text: [fmtTime(d.signeLe), d.numeroBL, d.signataire ? "signé par " + d.signataire : ""].filter(Boolean).join(" · ") })]));
        b.append(d.pdfId ? el("span", { class: "chip", text: "Sur le Drive" }) : el("span", { class: "chip wait", text: "À envoyer" }));
        b.onclick = () => ouvrirDetail(d.id);
        list.append(b);
      }
      $("r-device").textContent = "Cet appareil : " + Store.device;
    }
  }

  // ---------- détail d'une preuve ----------
  async function ouvrirDetail(id) {
    const d = Store.get(id); if (!d) return;
    const box = $("detail"); box.replaceChildren();
    const wrap = el("div", { class: "panel proof" });
    wrap.append(el("div", {}, [el("span", { class: "label", text: "Preuve de livraison" }), el("h1", { text: d.client || "Client non renseigné" })]));
    const dl = el("dl");
    const add = (k, v) => { if (v) dl.append(el("dt", { text: k }), el("dd", { text: v })); };
    add("Signé le", fmtDate(d.signeLe)); add("Signataire", d.signataire || "Non indiqué"); add("N° de BL", d.numeroBL); add("Date du BL", d.dateBL); add("Code client", d.codeClient); add("Adresse", d.adresse); add("Total TTC", d.totalTTC); add("Remarques", d.notes);
    wrap.append(dl);
    if (d.articles) { const ul = el("ul", { class: "articles" }); d.articles.split("\n").filter(Boolean).forEach(l => ul.append(el("li", { text: l }))); wrap.append(el("div", { class: "field" }, [el("span", { class: "label", text: "Articles" }), ul])); }
    const sig = d.sigKey ? await Store.getBlob(d.sigKey) : null;
    if (sig) wrap.append(el("div", { class: "field" }, [el("span", { class: "label", text: "Signature" }), el("div", { class: "sig-box" }, [el("img", { src: blobUrl(d.sigKey, sig), alt: "Signature du client" })])]));
    const sb = await scanBlob(d);
    if (sb) wrap.append(el("div", { class: "field" }, [el("span", { class: "label", text: "BL remis" }), el("img", { class: "photo-preview", src: blobUrl(sb.key, sb.blob), alt: "Scan du bon de livraison" })]));
    wrap.append(el("div", { class: "stamp", text: "Horodatage : " + d.signeLe + (d.fuseau ? " (" + d.fuseau + ")" : "") + (d.horsLigne ? " · signé sans réseau" : "") + " · Réf. " + d.id }));
    box.append(wrap);
    const https = u => /^https:\/\//.test(u || "") ? u : "";
    if (https(d.pdfUrl)) box.append(el("a", { class: "btn primary", href: https(d.pdfUrl), target: "_blank", rel: "noopener", text: "Ouvrir la preuve sur le Drive" }));
    if (sig) { const b = el("button", { class: "btn", type: "button", text: "Télécharger la preuve en PDF" }); b.onclick = async () => { const p = await pdfDe(d); if (p) telecharger(p, nomPdf(d)); }; box.append(b); }
    if (!sig && !https(d.pdfUrl)) box.append(el("div", { class: "status", text: "La preuve a été signée sur un autre appareil : elle sera sur le Drive dès que cet appareil l'aura envoyée." }));
    go("detail");
  }

  // ---------- réglages ----------
  function majReglages() { const s = Store.statut(); $("r-url").value = s.url; $("r-cle").value = s.cle; }
  $("r-save").onclick = async () => {
    const u = $("r-url").value.trim(), c = $("r-cle").value.trim(), st = $("r-status");
    if (!/^https:\/\/script\.google(usercontent)?\.com\//.test(u)) { setStatus(st, "err", "L'adresse doit commencer par https://script.google.com/"); return; }
    if (!c) { setStatus(st, "err", "Entre le code d'accès."); return; }
    setStatus(st, "", "Vérification…", true);
    try {
      if (!await Store.testerCle(u, c)) { setStatus(st, "err", "Code d'accès refusé par la feuille."); return; }
      await Store.reglages(u, c);
      setStatus(st, "ok", "Relié à la feuille Google. Les BL et les preuves vont s'y ranger.");
    } catch (_) { setStatus(st, "err", "Feuille injoignable. Vérifie l'adresse et le réseau."); }
  };
  $("r-export").onclick = () => {
    const d = new Date();
    telecharger(new Blob([JSON.stringify({ appli: "signature-bl", exporteLe: d.toISOString(), livraisons: Store.tout().map(x => ({ id: x.id, data: Object.assign({}, x, { id: undefined }) })) }, null, 1)], { type: "application/json" }),
      `signature-bl-sauvegarde-${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}.json`);
  };
  $("r-import").onchange = async e => {
    const f = e.target.files && e.target.files[0]; e.target.value = ""; if (!f) return;
    try {
      const j = JSON.parse(await f.text());
      let n = 0;
      for (const x of (j.livraisons || [])) { if (x && x.id && x.data && !Store.get(x.id)) { const dd = Object.assign({}, x.data); delete dd.id; await Store.poser(String(x.id), dd); n++; } }
      toast(n ? `${n} livraison${n > 1 ? "s" : ""} ajoutée${n > 1 ? "s" : ""}` : "Rien de nouveau dans ce fichier");
    } catch (_) { toast("Ce fichier n'est pas une sauvegarde Signature BL."); }
  };

  // ---------- démarrage ----------
  Store.onChange(() => { if (vue === "asigner" || vue === "signes") render(); else majConn(); });
  addEventListener("online", majConn); addEventListener("offline", majConn);
  try { navigator.storage && navigator.storage.persist && navigator.storage.persist().catch(() => {}); } catch (_) {}
  Store.load().then(() => { majReglages(); go("asigner"); Store.synchro(); });
})();
