/* Signature BL : feuille Google « Signatures BL – synchro » partagée entre le téléphone et l'ordinateur.
 *
 * À coller dans Extensions > Apps Script de la feuille, puis :
 *   1. Déployer > Nouveau déploiement > type « Application Web »,
 *      « Exécuter en tant que : moi », « Qui a accès : tout le monde ». Autoriser l'accès demandé.
 *   2. Choisir la fonction « installer » en haut et cliquer « Exécuter » (une seule fois) :
 *      crée le dossier « Signatures BL » à côté de la feuille et programme la sauvegarde
 *      du lundi matin par mail.
 *
 * Le code d'accès des appareils est dans la case A2 de l'onglet caché « _reglages ».
 * L'onglet caché « _sync » sert à la synchronisation : ne pas le modifier à la main.
 * L'onglet « Livraisons » se refait tout seul à chaque envoi (lecture seule).
 *
 * Dossier Drive « Signatures BL » (à côté de la feuille) :
 *   Preuves AAAA-MM  : un PDF par livraison signée (infos, signature, BL)
 *   Scans BL         : les scans et photos des BL
 *   Signatures       : les signatures seules (images)
 *   Clients / <NOM>  : une copie de chaque preuve signée, rangée par client
 */
const SYNC = "_sync";
const REGLAGES = "_reglages";
const HEAD = ["seq", "col", "id", "deleted", "data", "device", "modifie"];
const DOSSIER = "Signatures BL";
const FUSEAU = "Europe/Paris";

function out_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
function feuille_(nom, entete, cacher) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(nom);
  if (!sh) {
    sh = ss.insertSheet(nom);
    if (entete) sh.getRange(1, 1, 1, entete.length).setValues([entete]).setFontWeight("bold");
    sh.setFrozenRows(1);
    if (cacher) sh.hideSheet();
  }
  return sh;
}
function code_() {
  const sh = feuille_(REGLAGES, ["Code d'accès des appareils"], true);
  let c = String(sh.getRange("A2").getValue() || "").trim();
  if (!c) { c = "bl-" + Math.random().toString(36).slice(2, 8); sh.getRange("A2").setValue(c); }
  return c;
}
function lignes_() {
  const sh = feuille_(SYNC, HEAD, true);
  const n = sh.getLastRow() - 1;
  return { sh: sh, rows: n > 0 ? sh.getRange(2, 1, n, HEAD.length).getValues() : [] };
}
function vrai_(v) { return v === true || String(v).toLowerCase() === "true"; }
function docs_(rows) {
  const out = {};
  rows.forEach(r => {
    if (vrai_(r[3])) return;
    let d = null; try { d = JSON.parse(r[4]); } catch (e) {}
    if (d) (out[r[1]] || (out[r[1]] = [])).push({ id: String(r[2]), data: d });
  });
  return out;
}

/* ---------- dossiers du Drive ---------- */
function racine_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty("dossier");
  if (id) { try { const f = DriveApp.getFolderById(id); if (!f.isTrashed()) return f; } catch (e) {} }
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const parents = DriveApp.getFileById(ss.getId()).getParents();
  const parent = parents.hasNext() ? parents.next() : DriveApp.getRootFolder();
  const it = parent.getFoldersByName(DOSSIER);
  const f = it.hasNext() ? it.next() : parent.createFolder(DOSSIER);
  props.setProperty("dossier", f.getId());
  return f;
}
function sousDossier_(nom) {
  const r = racine_();
  const it = r.getFoldersByName(nom);
  return it.hasNext() ? it.next() : r.createFolder(nom);
}
function dansRacine_(file) {
  const rid = racine_().getId();
  const vus = {};
  let niv = [file.getParents()];
  for (let i = 0; i < 4 && niv.length; i++) {
    const suiv = [];
    niv.forEach(it => { while (it.hasNext()) { const p = it.next(); if (p.getId() === rid) vus.ok = true; suiv.push(p.getParents()); } });
    if (vus.ok) return true;
    niv = suiv;
  }
  return false;
}

/* GET ?cle=…&depuis=N : tout ce qui a changé depuis N
   GET ?cle=…&fichier=ID : un scan rangé dans le dossier « Signatures BL » (pour l'avoir sur le téléphone) */
function doGet(e) {
  const p = (e && e.parameter) || {};
  if (String(p.cle || "") !== code_()) return out_({ ok: false, erreur: "cle" });
  if (p.fichier) {
    try {
      const f = DriveApp.getFileById(String(p.fichier));
      if (!dansRacine_(f)) return out_({ ok: false, erreur: "fichier" });
      const b = f.getBlob();
      return out_({ ok: true, type: b.getContentType(), base64: Utilities.base64Encode(b.getBytes()) });
    } catch (err) { return out_({ ok: false, erreur: "fichier" }); }
  }
  const depuis = Number(p.depuis) || 0;
  const rows = lignes_().rows;
  let seq = 0;
  const docs = [];
  rows.forEach(r => {
    const s = Number(r[0]) || 0;
    if (s > seq) seq = s;
    if (s <= depuis) return;
    let data = null; try { data = r[4] ? JSON.parse(r[4]) : null; } catch (err) {}
    docs.push({ col: String(r[1]), id: String(r[2]), deleted: vrai_(r[3]), data: data });
  });
  return out_({ ok: true, seq: seq, docs: docs });
}

/* POST {cle, device, ops:[{col, id, deleted, data}]}
   POST {cle, device, fichier:{nom, type, dossier, base64}} : range un fichier dans le Drive */
function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return out_({ ok: false, erreur: "requete" }); }
  if (String(body.cle || "") !== code_()) return out_({ ok: false, erreur: "cle" });
  if (body.fichier) {
    try {
      const fi = body.fichier;
      const nom = String(fi.nom || "fichier").replace(/[\\/:*?"<>|]+/g, "_").slice(0, 120);
      const permis = { "Scans BL": 1, "Signatures": 1 };
      const dossier = /^Preuves \d{4}-\d{2}$/.test(String(fi.dossier)) || permis[fi.dossier] ? String(fi.dossier) : "Divers";
      const type = /^(image\/(jpeg|png)|application\/pdf)$/.test(String(fi.type)) ? String(fi.type) : "application/octet-stream";
      const blob = Utilities.newBlob(Utilities.base64Decode(String(fi.base64 || "")), type, nom);
      const f = sousDossier_(dossier).createFile(blob);
      return out_({ ok: true, id: f.getId(), url: f.getUrl() });
    } catch (err) {
      return out_({ ok: false, erreur: "drive : " + (err && err.message || err) });
    }
  }
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const t = lignes_(), sh = t.sh, rows = t.rows;
    let seq = rows.reduce((m, r) => Math.max(m, Number(r[0]) || 0), 0);
    const pos = {};
    rows.forEach((r, i) => { pos[r[1] + "/" + r[2]] = i; });
    const now = new Date();
    (body.ops || []).forEach(o => {
      if (!o || !o.col || !o.id) return;
      seq++;
      const row = [seq, String(o.col), String(o.id), !!o.deleted, o.deleted ? "" : JSON.stringify(o.data || {}), String(body.device || ""), now];
      const k = row[1] + "/" + row[2];
      if (k in pos) rows[pos[k]] = row; else { pos[k] = rows.length; rows.push(row); }
    });
    if (rows.length) sh.getRange(2, 1, rows.length, HEAD.length).setNumberFormat("@").setValues(rows.map(r => r.map(String)));
    try { lisible_(rows); } catch (err) { console.error(err); }
    return out_({ ok: true, seq: seq });
  } catch (err) {
    return out_({ ok: false, erreur: "feuille : " + (err && err.message || err) });
  } finally {
    lock.releaseLock();
  }
}

/* ---------- onglet lisible, refait à chaque envoi ---------- */
function lien_(url, texte) { return url ? '=HYPERLINK("' + String(url).replace(/"/g, "") + '";"' + texte + '")' : ""; }
function lisible_(rows) {
  const d = docs_(rows);
  const liv = (d.livraisons || []).map(x => x.data).sort((a, b) => (Number(b.signeLeMs || b.importeLeMs) || 0) - (Number(a.signeLeMs || a.importeLeMs) || 0));
  const entete = ["Statut", "Signé le", "Client", "Code client", "N° BL", "Date du BL", "Total TTC", "Signataire", "Adresse", "Articles", "Remarques", "Preuve PDF", "Scan du BL"];
  const sh = feuille_("Livraisons", entete, false);
  sh.clearContents();
  sh.getRange(1, 1, 1, entete.length).setValues([entete]).setFontWeight("bold");
  const lignes = liv.map(l => [
    l.statut === "signe" ? "Signé" : "À signer",
    l.signeLe ? Utilities.formatDate(new Date(l.signeLe), FUSEAU, "dd/MM/yyyy HH:mm") : "",
    l.client || "", l.codeClient || "", l.numeroBL || "", l.dateBL || "", l.totalTTC || "", l.signataire || "", l.adresse || "",
    String(l.articles || "").replace(/\n/g, " · "), l.notes || "",
    lien_(l.pdfUrl, "Ouvrir le PDF"), lien_(l.scanUrl || (l.pageOrder && l.pageOrder.length ? l["p_" + l.pageOrder[0] + "Url"] : ""), (l.pageOrder && l.pageOrder.length > 1) ? "Voir le scan (" + l.pageOrder.length + " p.)" : "Voir le scan")
  ]);
  if (lignes.length) sh.getRange(2, 1, lignes.length, entete.length).setValues(lignes);
}

/* ---------- sauvegarde du lundi par mail ---------- */
function sauvegardeHebdo() {
  const rows = lignes_().rows;
  const seq = rows.reduce((m, r) => Math.max(m, Number(r[0]) || 0), 0);
  const props = PropertiesService.getScriptProperties();
  const d = docs_(rows);
  const toutes = (d.livraisons || []);
  const depuis = Date.now() - 7 * 24 * 3600 * 1000;
  const semaine = toutes.filter(x => x.data.statut === "signe" && Number(x.data.signeLeMs) >= depuis)
    .sort((a, b) => Number(a.data.signeLeMs) - Number(b.data.signeLeMs));
  if (String(seq) === props.getProperty("dernierMail") && !semaine.length) return; // rien de neuf
  const jour = Utilities.formatDate(new Date(), FUSEAU, "yyyy-MM-dd");
  const json = Utilities.newBlob(JSON.stringify({ appli: "signature-bl", exporteLe: new Date().toISOString(), livraisons: toutes }), "application/json", "signature-bl-sauvegarde-" + jour + ".json");
  const pieces = [json];
  // Les PDF de la semaine, en un seul .zip, tant que le mail reste sous 20 Mo
  const pdfs = [];
  let taille = 0, tropGros = false;
  semaine.forEach(x => {
    if (!x.data.pdfId) return;
    try { const b = DriveApp.getFileById(x.data.pdfId).getBlob(); taille += b.getBytes().length; if (taille < 18 * 1024 * 1024) pdfs.push(b); else tropGros = true; } catch (e) {}
  });
  if (pdfs.length) pieces.push(Utilities.zip(pdfs, "preuves-semaine-" + jour + ".zip"));
  const liste = semaine.map(x => {
    const l = x.data;
    return "- " + Utilities.formatDate(new Date(l.signeLe), FUSEAU, "dd/MM HH:mm") + " · " + (l.client || "Client non renseigné") +
      (l.numeroBL ? " · " + l.numeroBL : "") + (l.signataire ? " · signé par " + l.signataire : "") + (l.pdfUrl ? "\n  " + l.pdfUrl : "");
  }).join("\n");
  const aSigner = toutes.filter(x => x.data.statut !== "signe").length;
  MailApp.sendEmail({
    to: Session.getEffectiveUser().getEmail(),
    subject: "Signature BL – sauvegarde de la semaine (" + semaine.length + " livraison" + (semaine.length > 1 ? "s" : "") + " signée" + (semaine.length > 1 ? "s" : "") + ")",
    body: "Livraisons signées ces 7 derniers jours : " + semaine.length + "\n\n" + (liste || "Aucune.") + "\n\n" +
      (aSigner ? aSigner + " BL encore à signer.\n\n" : "") +
      (pdfs.length ? "Les PDF de preuve sont dans le fichier .zip joint." + (tropGros ? " Certains étaient trop lourds pour le mail : ils sont dans le dossier « Signatures BL » du Drive." : "") + "\n" : "") +
      "Le fichier .json est la sauvegarde complète. Pour la remettre dans l'appli : Signés › Réglages › Importer une sauvegarde.",
    attachments: pieces
  });
  props.setProperty("dernierMail", String(seq));
}

/* ---------- un dossier par client : Signatures BL / Clients / <NOM DU CLIENT> ----------
   Une copie de chaque preuve signée y est rangée (l'original reste dans « Preuves AAAA-MM »).
   Les variantes d'un même nom (accents, majuscules, ponctuation) vont dans le même dossier ;
   quand le BL a un code client, c'est lui qui décide du dossier. Tourne tout seul toutes les 15 minutes. */
function nomClient_(s) {
  return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase()
    .replace(/[^A-Z0-9&' -]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
}
function rangerParClient() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(5000)) return;
  try {
    const props = PropertiesService.getScriptProperties();
    let faits = {}; try { faits = JSON.parse(props.getProperty("classes") || "{}"); } catch (e) {}
    let cartes = {}; try { cartes = JSON.parse(props.getProperty("dossiersClients") || "{}"); } catch (e) {}
    const clients = sousDossier_("Clients");
    const docs = (docs_(lignes_().rows).livraisons || []).map(x => x.data).filter(l => l.statut === "signe" && l.pdfId && !faits[l.pdfId]);
    const debut = Date.now();
    docs.forEach(l => {
      if (Date.now() - debut > 4 * 60 * 1000) return;            // on reprend au passage suivant
      const nom = nomClient_(l.client) || "CLIENT NON RENSEIGNE";
      const cle = l.codeClient ? "code:" + nomClient_(l.codeClient) : "nom:" + nom;
      let dossier = null;
      const id = cartes[cle] || cartes["nom:" + nom];
      if (id) { try { dossier = DriveApp.getFolderById(id); if (dossier.isTrashed()) dossier = null; } catch (e) { dossier = null; } }
      if (!dossier) {
        const it = clients.getFoldersByName(nom);
        dossier = it.hasNext() ? it.next() : clients.createFolder(nom);
      }
      cartes[cle] = dossier.getId(); cartes["nom:" + nom] = dossier.getId();
      try {
        const f = DriveApp.getFileById(l.pdfId);
        if (!dossier.getFilesByName(f.getName()).hasNext()) f.makeCopy(f.getName(), dossier);
        faits[l.pdfId] = 1;
      } catch (e) { console.warn("Preuve introuvable", l.pdfId, e); }
    });
    props.setProperty("classes", JSON.stringify(faits));
    props.setProperty("dossiersClients", JSON.stringify(cartes));
  } finally { lock.releaseLock(); }
}

/* À lancer depuis l'éditeur (une fois, et de nouveau après avoir recollé une nouvelle version du script) :
   dossier Drive, code d'accès, sauvegarde du lundi vers 7 h, rangement par client toutes les 15 minutes.
   Le premier lancement envoie tout de suite un mail de sauvegarde ; les suivants non. */
function installer() {
  ScriptApp.getProjectTriggers().filter(t => ["sauvegardeHebdo", "rangerParClient"].indexOf(t.getHandlerFunction()) >= 0).forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger("sauvegardeHebdo").timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(7).inTimezone(FUSEAU).create();
  ScriptApp.newTrigger("rangerParClient").timeBased().everyMinutes(15).create();
  code_();
  ["Scans BL", "Signatures", "Clients"].forEach(sousDossier_);
  lisible_(lignes_().rows);
  rangerParClient();
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty("dernierMail")) sauvegardeHebdo();
}
