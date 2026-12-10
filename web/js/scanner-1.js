// Extrait de scanner.html (lot 7 : plus de script en ligne, CSP sans 'unsafe-inline').
const currentUser = btAuth.getUser();
let html5QrCode;

// Variables globales : event_id courant + interval refresh
let currentEventId = null;
let statsRefreshInterval = null;

document.addEventListener("DOMContentLoaded", async () => {
  // Garde auth (déplacée ici pour éviter race condition <head>)
  // Lot I : l'organisateur contrôle aussi ses entrées (tableau de bord → « Ouvrir le scanner »)
  if (typeof requireAuth === "function") requireAuth(["agent", "organizer", "organisation"]);
  if (estOrganisateur()) preparerSortieOrganisateur();

  const pageTitle = document.getElementById("scanner-title");
  const eventDemande = parseInt(new URLSearchParams(location.search).get("event") || "", 10) || null;

  // Récupération du nom + ID de l'event courant
  try {
    // Organisateur : ?event= (bouton du tableau de bord) sinon événement en cours ou prochain (serveur)
    const response = await btApi.get("/agent/current-event" +
      (estOrganisateur() && eventDemande ? "?event_id=" + eventDemande : ""));
    if (pageTitle) {
      pageTitle.textContent = `Scanner - ${response.event_name}`;
    }
    document.title = `Scanner - ${response.event_name}`;
    // event_id : depuis la réponse OU depuis le user en localStorage (fallback)
    currentEventId = response.event_id || (btAuth.getUser() || {}).agent_event_id || null;
    isPrivateEvent = response.visibility === "private";
    if (response.can_switch) renderChoixEvenement(response.events || [], currentEventId, response.event_name);
    if (estOrganisateur() && !currentEventId && pageTitle) pageTitle.textContent = "Aucun événement à contrôler";
    if (currentEventId) {
      lsSet("goevent_offline_meta:" + currentEventId, { private: isPrivateEvent, title: response.event_name });
      lsSet("goevent_offline_last", currentEventId);   // démarrage hors ligne (purgé à la déconnexion)
    }
  } catch (error) {
    if (pageTitle)
      pageTitle.textContent = "Scanner - Contrôle des billets";
    // Hors ligne : dernier événement contrôlé sur ce téléphone (le profil n'est plus stocké)
    currentEventId = (estOrganisateur() && eventDemande) || (btAuth.getUser() || {}).agent_event_id
      || lsGet("goevent_offline_last", null) || null;
    // Hors ligne au démarrage : on reprend ce qui a été enregistré sur le téléphone
    const meta = currentEventId ? lsGet("goevent_offline_meta:" + currentEventId, null) : null;
    if (meta) {
      isPrivateEvent = !!meta.private;
      if (pageTitle && meta.title) pageTitle.textContent = `Scanner - ${meta.title}`;
    }
  }
  if (isPrivateEvent) initOffline();
  else if (currentEventId) initTicketOffline();   // lot G : billets contrôlables hors ligne

  // Lancer les stats temps réel si on a un event_id
  if (currentEventId) {
    loadScanStats();
    statsRefreshInterval = setInterval(loadScanStats, 30000); // /30s
  } else {
    // Pas d'event_id : cacher le bandeau (pas d'erreur visible à l'agent)
    const card = document.getElementById("scan-stats-card");
    if (card) card.classList.add("hidden");
  }

  // Préparation et allumage de la caméra
  html5QrCode = new Html5Qrcode("reader");
  demarrerScanner();
});

// ════════════════════════════════════════════════════════
// STATS TEMPS RÉEL — refresh /30s + après chaque scan
// ════════════════════════════════════════════════════════
async function loadScanStats() {
  if (!currentEventId) return;

  const spinner = document.getElementById("stat-refresh-spinner");
  if (spinner) {
    spinner.classList.remove("hidden");
    spinner.style.animation = "spin 1s linear infinite";
  }

  try {
    const stats = await btApi.get(`/tickets/scan/stats/${currentEventId}`);

    const entered = stats.total_entered ?? 0;
    const expected = stats.total_confirmed ?? 0;
    const remaining = stats.total_remaining ?? 0;
    const rate = stats.entry_rate_pct ?? 0;

    const setText = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };

    setText("stat-entered", entered.toLocaleString("fr-FR"));
    setText("stat-expected", expected.toLocaleString("fr-FR"));
    setText("stat-remaining", remaining.toLocaleString("fr-FR"));
    setText("stat-rate", `${Math.round(rate)}%`);

    // Barre de progression de fond
    const progressBar = document.getElementById("stats-progress-bar");
    if (progressBar) {
      const pct = expected > 0 ? Math.min(100, (entered / expected) * 100) : 0;
      progressBar.style.width = pct + "%";
    }
  } catch (err) {
    console.warn("Erreur chargement stats:", err);
    if (isPrivateEvent && isNetworkError(err)) { setNet(false); updateLocalStats(); }
    // On garde les anciennes valeurs affichées (pas de flash "—")
  } finally {
    if (spinner) {
      spinner.classList.add("hidden");
      spinner.style.animation = "";
    }
  }
}

function demarrerScanner() {
  // Configuration : 10 images par seconde, zone de scan carrée
  const config = { fps: 10, qrbox: { width: 250, height: 250 } };

  // On force l'utilisation de la caméra arrière ("environment")
  html5QrCode
    .start(
      { facingMode: "environment" },
      config,
      onScanSuccess,
      onScanFailure,
    )
    .catch((err) => {
      console.error("Erreur d'accès à la caméra :", err);
      btToast(
        "Impossible d'accéder à la caméra. Vérifiez les permissions.",
        "error",
      );
      // Afficher un bouton de récupération
      const reader = document.getElementById("reader");
      if (reader) {
        reader.innerHTML = `
          <div class="bg-red-50 border-2 border-red-200 rounded-3xl p-8 text-center">
            <span class="material-symbols-outlined text-red-500 text-6xl mb-3">videocam_off</span>
            <p class="font-bold text-red-700 mb-4">Caméra inaccessible</p>
            <p class="text-sm text-red-600 mb-4">Vérifiez que vous avez autorisé l'accès à la caméra dans les paramètres de votre navigateur.</p>
            <button data-on-click="reload()" class="px-6 py-3 bg-red-500 text-white rounded-full font-bold hover:bg-red-600 active:scale-95 transition-all">
              Réessayer
            </button>
          </div>
        `;
      }
    });
}

// ════════════════════════════════════════════════════════
// SCAN — billets (en ligne) et pass d'invitation (en ligne + hors ligne)
// ════════════════════════════════════════════════════════
const INV_RE = /\/i\/([A-Za-z0-9_-]{20,64})(?:[\/?#]|$)/;
let isPrivateEvent = false;
let lastScan = null;        // { text, token, uuid } : tentative en cours
const ONLINE_TIMEOUT_MS = 5000;

function lsGet(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } }
function newUuid() {
  if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
  return "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
    (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16));
}
function deviceId() {
  let id = lsGet("goevent_scanner_device", null);
  if (!id) { id = newUuid(); lsSet("goevent_scanner_device", id); }
  return id;
}
async function sha256hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise((_, reject) => setTimeout(() => {
    const e = new Error("Réseau trop lent"); e.offline = true; reject(e);
  }, ms))]);
}
function isNetworkError(e) {
  return !!e && (e.offline === true || e instanceof TypeError || /Failed to fetch|NetworkError|Load failed|Hors ligne/i.test(e.message || ""));
}
function beep(ok) {
  try {
    if (navigator.vibrate) navigator.vibrate(ok ? 100 : [80, 60, 80]);
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.connect(gain); gain.connect(ctx.destination);
    osc.frequency.value = ok ? 800 : 300;
    gain.gain.setValueAtTime(0.3, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.15);
    osc.start(); osc.stop(ctx.currentTime + 0.15);
  } catch (e) { /* pas de retour sonore disponible */ }
}

// ── Affichage du résultat ──────────────────────────────
function showResult(kind, title, name, detail, eventLabel, reason) {
  const ok = kind === "ok";
  const iconDiv = document.getElementById("result-icon");
  iconDiv.className = "w-24 h-24 rounded-full flex items-center justify-center mb-4 text-white shadow-lg " +
    (ok ? "bg-green-500" : kind === "ask" ? "bg-amber-500" : "bg-red-500");
  iconDiv.innerHTML = '<span class="material-symbols-outlined text-5xl" style="font-variation-settings: \'FILL\' 1">' +
    (ok ? "check_circle" : kind === "ask" ? "group" : "cancel") + "</span>";
  const statusEl = document.getElementById("result-status");
  statusEl.textContent = title;
  statusEl.className = "text-3xl font-black mb-2 uppercase tracking-wide " +
    (ok ? "text-green-600" : kind === "ask" ? "text-amber-600" : "text-red-600");
  document.getElementById("result-fan").textContent = name || "";
  const det = document.getElementById("result-detail");
  det.textContent = detail || ""; det.classList.toggle("hidden", !detail);
  document.getElementById("result-event").textContent = eventLabel || "";
  const reasonEl = document.getElementById("result-reason");
  reasonEl.textContent = reason || ""; reasonEl.classList.toggle("hidden", !reason);
  document.getElementById("count-picker").classList.add("hidden");
  document.getElementById("reentry-picker").classList.add("hidden");
  document.getElementById("btn-next-scan").classList.remove("hidden");
  const modal = document.getElementById("scan-result");
  modal.classList.remove("hidden"); modal.classList.add("flex");
  if (kind !== "ask") beep(ok);
}
function guestDetail(r) {
  const parts = [];
  if (r.table) parts.push("Table " + r.table);
  if (r.category) parts.push(r.category);
  if (r.seats > 1) parts.push((r.seats_used || 0) + "/" + r.seats + " entrées");
  return parts.join(" · ");
}
function askCount(name, remaining, detail, eventLabel, onChoose) {
  showResult("ask", "PASS GROUPE", name, detail, eventLabel, null);
  const box = document.getElementById("count-buttons");
  box.innerHTML = "";
  for (let i = 1; i <= Math.min(remaining, 20); i++) {
    const b = document.createElement("button");
    b.className = "py-3 rounded-2xl bg-[#00502c] text-white font-black text-lg active:scale-95";
    b.textContent = String(i);
    b.onclick = () => onChoose(i);
    box.appendChild(b);
  }
  document.getElementById("count-picker").classList.remove("hidden");
  document.getElementById("btn-next-scan").classList.add("hidden");
}

// Séances : déjà entré dans la séance en cours → l'agent décide (retour non compté)
function askReentry(name, detail, eventLabel, enteredAt, onYes) {
  showResult("ask", "DÉJÀ ENTRÉ", name, detail, eventLabel, null);
  document.getElementById("reentry-text").textContent =
    "Entré(e) " + (enteredAt ? "à " + enteredAt + " " : "") + "pendant cette séance. Sortie puis retour ?";
  document.getElementById("btn-reentry-yes").onclick = onYes;
  document.getElementById("reentry-picker").classList.remove("hidden");
  document.getElementById("btn-next-scan").classList.add("hidden");
  beep(false);
}
function refuseReentry() {
  showResult("bad", "REFUSÉ", document.getElementById("result-fan").textContent, "", "", "Retour refusé par l'agent.");
}

// 4. Le cœur du système : Que se passe-t-il quand un QR est détecté ?
async function onScanSuccess(decodedText, decodedResult) {
  html5QrCode.pause(true);
  const m = INV_RE.exec(decodedText || "");
  lastScan = { text: decodedText, token: m ? m[1] : null, uuid: newUuid() };
  if (lastScan.token && isPrivateEvent) return scanInvitation(null);
  if (!lastScan.token && !isPrivateEvent) return scanTicket();
  try {
    const response = await btApi.post("/scan", { qr_data: decodedText, client_uuid: lastScan.uuid });
    if (response && response.needs_count) {
      return askCount(response.guest_name, response.remaining, guestDetail(response), response.event, (n) => scanInvitation(n));
    }
    if (response && response.needs_reentry) {
      return askReentry(response.guest_name, guestDetail(response), sessionEvent(response), response.entered_at, () => scanInvitation(null, true));
    }
    if (response && response.valid === true) {
      const name = response.kind === "invitation" ? response.guest_name
        : (response.message ? response.message.replace("Validé ! ", "").replace(" peut entrer.", "") : "Client vérifié");
      showResult("ok", "ACCÈS AUTORISÉ", name, response.kind === "invitation" ? guestDetail(response) : "", response.event || "Événement");
    }
  } catch (error) {
    showResult("bad", "REFUSÉ", lastScan.token ? "Pass invalide" : "Billet Invalide", "", "",
      error.message || error.detail || "Ce QR Code n'est pas reconnu.");
  }
}

// Pass d'invitation : en ligne d'abord, bascule hors ligne si le réseau ne répond pas
function sessionEvent(r) { return (r.event || "") + (r.session ? " · " + r.session : ""); }
async function scanInvitation(count, reentry) {
  const body = { qr_data: lastScan.text, client_uuid: lastScan.uuid };
  if (count) body.count = count;
  if (reentry) body.reentry = true;
  try {
    const r = await withTimeout(btApi.post("/scan", body), ONLINE_TIMEOUT_MS);
    setNet(true);
    if (!r) return;
    if (r.needs_count) return askCount(r.guest_name, r.remaining, guestDetail(r), sessionEvent(r), (n) => scanInvitation(n));
    if (r.needs_reentry) return askReentry(r.guest_name, guestDetail(r), sessionEvent(r), r.entered_at, () => scanInvitation(null, true));
    if (r.valid) {
      applyLocal(lastScan.token, r.admitted || 0);
      showResult("ok", r.duplicate ? "DÉJÀ ENREGISTRÉ" : r.reentry ? "RETOUR AUTORISÉ" : "ACCÈS AUTORISÉ", r.guest_name,
        (r.admitted ? r.admitted + " personne(s) · " : "") + guestDetail(r), sessionEvent(r));
    }
  } catch (e) {
    if (isNetworkError(e)) { setNet(false); return scanOffline(count, reentry); }
    showResult("bad", "REFUSÉ", "Pass refusé", "", "", e.message || "Pass non reconnu.");
  }
}

// ════════════════════════════════════════════════════════
// HORS LIGNE (événements privés) — liste locale + file de synchro
// La liste ne contient que l'EMPREINTE SHA-256 des jetons, jamais le jeton.
// ════════════════════════════════════════════════════════
const listKey = () => "goevent_offline_list:" + currentEventId;
const queueKey = () => "goevent_offline_queue:" + currentEventId;
let tokenHashCache = {};
// Séances (événement sur plusieurs jours) : séance en cours d'après l'HORLOGE DU TÉLÉPHONE.
// Les places du pass sont disponibles à chaque séance ; g.us = { id séance: personnes entrées }.
function hasSessions(list) { return !!(list && list.sessions && list.sessions.length); }
function curSession(list) {
  if (!hasSessions(list)) return null;
  const now = Date.now();
  return list.sessions.find((x) => now >= new Date(x.start).getTime() - (x.doors || 0) * 60000 && now <= new Date(x.end).getTime()) || null;
}
function nextSession(list) {
  const now = Date.now();
  return (list.sessions || []).find((x) => new Date(x.start).getTime() - (x.doors || 0) * 60000 > now) || null;
}
function usedNow(list, g) {
  if (!hasSessions(list)) return g.u;
  const s = curSession(list);
  return s && g.us ? (g.us[String(s.id)] || 0) : 0;
}
function addUsed(list, g, count, sid) {
  g.u += count;
  if (hasSessions(list) && sid) { g.us = g.us || {}; g.us[String(sid)] = (g.us[String(sid)] || 0) + count; }
}
function noSessionReason(list) {
  const n = nextSession(list);
  if (!n) return "Événement terminé : plus aucune séance de contrôle.";
  const d = new Date(n.start);
  return "Pas de séance en cours. Prochaine : " + n.label + ", " +
    d.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "short" }) + " à " +
    d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) + ". Vérifiez l'heure du téléphone.";
}

function setNet(online) {
  const dot = document.getElementById("net-dot"), label = document.getElementById("net-label");
  if (!dot) return;
  dot.className = "w-2.5 h-2.5 rounded-full " + (online ? "bg-green-500" : "bg-red-500");
  label.textContent = online ? "En ligne" : "Hors ligne : contrôle sur la liste du téléphone";
}
function renderOfflineInfo() {
  if (!isPrivateEvent) return renderTicketOffline();
  const list = lsGet(listKey(), null), q = lsGet(queueKey(), []);
  const info = document.getElementById("offline-info"), sync = document.getElementById("sync-info");
  const cs = curSession(list);
  if (info) info.textContent = list
    ? `Liste hors ligne : ${list.guests.length} pass · ${new Date(list.saved_at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}` +
      (hasSessions(list) ? " · " + (cs ? "Séance : " + cs.label : "aucune séance en cours") : "")
    : "Liste hors ligne : non téléchargée";
  if (sync) { sync.textContent = q.length ? `${q.length} entrée(s) à synchroniser` : ""; sync.classList.toggle("hidden", !q.length); }
  if (!navigator.onLine || document.getElementById("net-label").textContent.startsWith("Hors")) updateLocalStats();
}
function updateLocalStats() {
  const list = lsGet(listKey(), null);
  if (!list) return;
  let expected = 0, entered = 0;
  list.guests.forEach((g) => { if (!g.r) { expected += g.s; entered += Math.min(usedNow(list, g), g.s); } });
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set("stat-entered", entered.toLocaleString("fr-FR"));
  set("stat-expected", expected.toLocaleString("fr-FR"));
  set("stat-remaining", Math.max(0, expected - entered).toLocaleString("fr-FR"));
  set("stat-rate", (expected ? Math.round(entered / expected * 100) : 0) + "%");
}
function purgeExpiredLists() {
  // Données d'invités sur le téléphone : effacées 48 h après l'événement
  try {
    Object.keys(localStorage).filter((k) => k.indexOf("goevent_offline_list:") === 0 ||
                                            k.indexOf("goevent_offline_tlist:") === 0).forEach((k) => {
      const l = lsGet(k, null);
      const end = l && l.event && (l.event.ends || l.event.date);
      if (end && Date.now() > new Date(end + (/[zZ]|[+-]\d\d:?\d\d$/.test(end) ? "" : "Z")).getTime() + 48 * 3600 * 1000) {
        localStorage.removeItem(k);
        localStorage.removeItem(k.replace("_list:", "_meta:"));
      }
    });
  } catch (e) { /* stockage indisponible */ }
}
async function refreshOfflineList(manual) {
  if (!isPrivateEvent) return refreshTicketList(manual);
  if (!currentEventId) return;
  try {
    await syncQueue();
    const data = await withTimeout(btApi.get(`/invitations/offline/${currentEventId}`), 15000);
    if (!data) return;
    // Les entrées encore en file (pas synchronisées) restent comptées localement
    const pending = {};
    lsGet(queueKey(), []).forEach((it) => { if (!it.reentry) (pending[it.h] = pending[it.h] || []).push(it); });
    data.guests.forEach((g) => { (pending[g.h] || []).forEach((it) => addUsed(data, g, it.count, it.sid)); });
    data.saved_at = Date.now();
    if (!lsSet(listKey(), data)) btToast("Stockage du téléphone plein : liste hors ligne non enregistrée.", "error");
    setNet(true);
    if (manual) btToast(`Liste hors ligne à jour (${data.guests.length} pass).`, "success");
  } catch (e) {
    if (isNetworkError(e)) setNet(false);
    else if (manual) btToast(e.message || "Liste indisponible", "error");
  }
  renderOfflineInfo();
}
// Entrée validée en ligne : la liste locale suit, pour qu'une bascule hors ligne ne ré-admette pas
async function applyLocal(token, count) {
  if (!count || !lsGet(listKey(), null)) return;
  let h = tokenHashCache[token];
  if (!h) { try { h = await sha256hex(token); tokenHashCache[token] = h; } catch (e) { return; } }
  applyLocalHash(h, count);
}
function applyLocalHash(h, count) {
  const list = lsGet(listKey(), null);
  const g = count && list && list.guests.find((x) => x.h === h);
  const s = curSession(list);
  if (g) { addUsed(list, g, count, s && s.id); lsSet(listKey(), list); }
}
async function scanOffline(count, reentry) {
  const list = lsGet(listKey(), null);
  if (!list) {
    return showResult("bad", "HORS LIGNE", "Liste non disponible", "", "",
      "Pas de réseau et la liste hors ligne n'a pas été téléchargée. Reconnectez-vous puis « Actualiser la liste ».");
  }
  let h;
  try { h = tokenHashCache[lastScan.token] || await sha256hex(lastScan.token); }
  catch (e) { return showResult("bad", "HORS LIGNE", "Contrôle impossible", "", "", "Navigateur non compatible avec le contrôle hors ligne."); }
  tokenHashCache[lastScan.token] = h;
  const g = list.guests.find((x) => x.h === h);
  const label = (list.event && list.event.title ? list.event.title : "") + " · hors ligne";
  if (!g) return showResult("bad", "REFUSÉ", "Pass introuvable", "", label, "Ce pass n'est pas sur la liste de l'événement.");
  const sess = curSession(list);
  if (hasSessions(list) && !sess) return showResult("bad", "REFUSÉ", g.n, "", label, noSessionReason(list));
  const slabel = label + (sess ? " · " + sess.label : "");
  const used = usedNow(list, g);
  const info = { table: g.t, category: g.c, seats: g.s, seats_used: used };
  if (g.r) return showResult("bad", "REFUSÉ", g.n, guestDetail(info), slabel, "Pass ANNULÉ par l'organisateur.");
  const remaining = g.s - used;
  if (remaining <= 0 && sess) {
    if (!reentry) return askReentry(g.n, guestDetail(info), slabel, null, () => scanOffline(null, true));
    const q = lsGet(queueKey(), []);
    q.push({ uuid: lastScan.uuid, h, count: 1, at: new Date().toISOString(), reentry: true, sid: sess.id });
    lsSet(queueKey(), q);
    renderOfflineInfo();
    return showResult("ok", "RETOUR AUTORISÉ", g.n, guestDetail(info), slabel);
  }
  if (remaining <= 0) return showResult("bad", "REFUSÉ", g.n, guestDetail(info), label, `Pass COMPLET : ${g.u}/${g.s} déjà entré(s).`);
  if (!count) {
    if (remaining > 1) return askCount(g.n, remaining, guestDetail(info), slabel, (n) => scanOffline(n));
    count = 1;
  }
  count = Math.min(count, remaining);
  addUsed(list, g, count, sess && sess.id);
  lsSet(listKey(), list);
  const q = lsGet(queueKey(), []);
  q.push({ uuid: lastScan.uuid, h, count, at: new Date().toISOString(), sid: sess ? sess.id : null });
  lsSet(queueKey(), q);
  renderOfflineInfo();
  showResult("ok", "ACCÈS AUTORISÉ", g.n, count + " personne(s) · " + guestDetail({ ...info, seats_used: used + count }), slabel);
}
let syncing = false;
async function syncQueue() {
  if (syncing || !currentEventId) return;
  const q = lsGet(queueKey(), []);
  if (!q.length) return;
  syncing = true;
  try {
    const items = q.slice(0, 200).map((it) => ({ uuid: it.uuid, h: it.h, count: it.count, at: it.at, source: it.source,
                                                  reason: it.reason, reentry: !!it.reentry }));
    const res = await withTimeout(btApi.post("/invitations/checkins/sync", { device_id: deviceId(), items }), 15000);
    if (!res) return;
    const done = {};
    let conflicts = 0;
    res.results.forEach((r) => { done[r.uuid] = true; if (r.status === "conflict") conflicts++; });
    lsSet(queueKey(), lsGet(queueKey(), []).filter((it) => !done[it.uuid]));
    setNet(true);
    if (conflicts) btToast(`${conflicts} pass déjà utilisé(s) sur un autre téléphone : signalé(s) à l'organisateur.`, "info");
  } catch (e) {
    if (isNetworkError(e)) setNet(false);
  } finally {
    syncing = false;
    renderOfflineInfo();
  }
}
// ════════════════════════════════════════════════════════
// ENTRÉE MANUELLE — recherche par nom / table, en ligne puis liste du téléphone
// Vérification : 4 derniers chiffres (comparés à l'empreinte PBKDF2 hors ligne,
// jamais au numéro) ou « identité vérifiée ». Motif obligatoire.
// ════════════════════════════════════════════════════════
let manualSel = null, manualTimer = null, manualSeq = 0, manualCount = 1;
const $m = (id) => document.getElementById(id);
const normTxt = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
async function pbkdf2hex(text, saltHex, iterations) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(text), "PBKDF2", false, ["deriveBits"]);
  const salt = new Uint8Array(saltHex.match(/../g).map((x) => parseInt(x, 16)));
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations, hash: "SHA-256" }, key, 256);
  return Array.from(new Uint8Array(bits)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
function openManual() {
  try { html5QrCode.pause(true); } catch (e) { /* caméra déjà en pause */ }
  manualSel = null;
  $m("manual-q").value = "";
  $m("manual-results").innerHTML = '<p class="text-sm text-gray-500">Tapez au moins 2 lettres du nom ou le n° de table.</p>';
  $m("manual-search-step").classList.remove("hidden");
  $m("manual-confirm-step").classList.add("hidden");
  const modal = $m("manual-modal");
  modal.classList.remove("hidden"); modal.classList.add("flex");
  setTimeout(() => $m("manual-q").focus(), 50);
}
function closeManual(resume) {
  const modal = $m("manual-modal");
  modal.classList.add("hidden"); modal.classList.remove("flex");
  manualSel = null;
  if (resume) { try { html5QrCode.resume(); } catch (e) { /* caméra non démarrée */ } }
}
function manualBack() {
  manualSel = null;
  $m("manual-confirm-step").classList.add("hidden");
  $m("manual-search-step").classList.remove("hidden");
}
function onManualInput() { clearTimeout(manualTimer); manualTimer = setTimeout(runManualSearch, 250); }
function manualMsg(text, cls) {
  const p = document.createElement("p");
  p.className = "text-sm " + (cls || "text-gray-500");
  p.textContent = text;
  $m("manual-results").replaceChildren(p);
}
async function runManualSearch() {
  const q = $m("manual-q").value.trim(), seq = ++manualSeq;
  if (q.length < 2) return manualMsg("Tapez au moins 2 lettres du nom ou le n° de table.");
  let rows, offline = false;
  try {
    const d = await withTimeout(btApi.get(`/invitations/events/${currentEventId}/search?q=${encodeURIComponent(q)}`), ONLINE_TIMEOUT_MS);
    if (!d) return;
    setNet(true);
    rows = d.guests.map((g) => ({ id: g.id, h: g.h, name: g.guest_name, table: g.table, category: g.category,
      seats: g.seats, used: g.seats_used, revoked: g.revoked, hasPhone: g.has_phone }));
  } catch (e) {
    if (seq !== manualSeq) return;
    if (!isNetworkError(e)) return manualMsg(e.message || "Recherche impossible.", "text-red-600 font-bold");
    setNet(false); offline = true;
    const list = lsGet(listKey(), null);
    if (!list) return manualMsg("Pas de réseau et la liste hors ligne n'a pas été téléchargée.", "text-red-600 font-bold");
    const nq = normTxt(q);
    rows = list.guests.filter((g) => normTxt(g.n).includes(nq) || normTxt(g.t).includes(nq)).slice(0, 20)
      .map((g) => ({ id: null, h: g.h, name: g.n, table: g.t, category: g.c, seats: g.s, used: usedNow(list, g), revoked: g.r, hasPhone: !!g.ph }));
  }
  if (seq !== manualSeq) return;
  if (!rows.length) return manualMsg("Aucun invité trouvé" + (offline ? " (liste du téléphone)." : "."));
  const box = $m("manual-results");
  box.replaceChildren();
  if (offline) { const p = document.createElement("p"); p.className = "text-[11px] font-bold text-amber-700"; p.textContent = "Hors ligne : recherche sur la liste du téléphone"; box.appendChild(p); }
  rows.forEach((r) => {
    const left = r.seats - r.used, blocked = r.revoked || left <= 0;
    const b = document.createElement("button");
    b.type = "button";
    b.className = "w-full text-left px-4 py-3 rounded-2xl border flex items-center justify-between gap-3 " +
      (blocked ? "border-gray-100 bg-gray-50 opacity-60" : "border-gray-200 active:scale-[.98]");
    const info = document.createElement("span");
    const n = document.createElement("span"); n.className = "block font-black text-gray-900"; n.textContent = r.name;
    const dt = document.createElement("span"); dt.className = "block text-xs text-gray-500";
    dt.textContent = guestDetail({ table: r.table, category: r.category, seats: r.seats, seats_used: r.used }) || "1 personne";
    info.append(n, dt);
    const badge = document.createElement("span");
    badge.className = "shrink-0 text-xs font-black px-2 py-1 rounded-full " +
      (r.revoked ? "bg-red-50 text-red-600" : left <= 0 ? "bg-gray-200 text-gray-600" : "bg-green-50 text-green-700");
    badge.textContent = r.revoked ? "ANNULÉ" : left <= 0 ? "COMPLET" : left + " place" + (left > 1 ? "s" : "");
    b.append(info, badge);
    if (!blocked) b.onclick = () => selectManual(r);
    box.appendChild(b);
  });
}
function selectManual(r) {
  manualSel = Object.assign({ uuid: newUuid() }, r);
  manualCount = 1;
  const left = r.seats - r.used;
  $m("m-name").textContent = r.name;
  $m("m-detail").textContent = [r.table ? "Table " + r.table : "", r.category || "", left + " place(s) restante(s) sur " + r.seats]
    .filter(Boolean).join(" · ");
  const box = $m("m-count");
  box.replaceChildren();
  for (let i = 1; i <= Math.min(left, 20); i++) {
    const b = document.createElement("button");
    b.type = "button"; b.textContent = String(i); b.dataset.n = String(i);
    b.onclick = () => { manualCount = i; paintCount(); };
    box.appendChild(b);
  }
  paintCount();
  $m("m-last4-box").classList.toggle("hidden", !r.hasPhone);
  $m("m-last4").value = ""; $m("m-identity").checked = false; $m("m-reason").value = "";
  $m("m-error").classList.add("hidden");
  $m("m-submit").disabled = false;
  $m("manual-search-step").classList.add("hidden");
  $m("manual-confirm-step").classList.remove("hidden");
}
function paintCount() {
  Array.from($m("m-count").children).forEach((b) => {
    b.className = "py-3 rounded-2xl font-black text-lg active:scale-95 " +
      (Number(b.dataset.n) === manualCount ? "bg-[#00502c] text-white" : "bg-gray-100 text-gray-800");
  });
}
function mErr(text) {
  const el = $m("m-error");
  el.textContent = text; el.classList.remove("hidden");
  $m("m-submit").disabled = false;
}
async function submitManual() {
  if (!manualSel) return;
  const reason = $m("m-reason").value.trim().slice(0, 150);
  const last4 = $m("m-last4").value.replace(/\D/g, "");
  const identity = $m("m-identity").checked;
  $m("m-error").classList.add("hidden");
  if (last4 && last4.length !== 4) return mErr("Saisissez exactement 4 chiffres.");
  if (!last4 && !identity) return mErr("Vérification requise : 4 derniers chiffres du téléphone ou « identité vérifiée ».");
  if (reason.length < 3) return mErr("Indiquez le motif (3 caractères minimum).");
  $m("m-submit").disabled = true;
  const sel = manualSel, count = manualCount;
  if (sel.id) {
    try {
      const r = await withTimeout(btApi.post("/invitations/manual-checkin", { guest_id: sel.id, count, reason,
        last4: last4 || null, identity_checked: identity, client_uuid: sel.uuid }), ONLINE_TIMEOUT_MS);
      setNet(true);
      if (r && r.valid) {
        if (sel.h) applyLocalHash(sel.h, r.admitted || 0);
        closeManual(false);
        showResult("ok", r.duplicate ? "DÉJÀ ENREGISTRÉ" : "ENTRÉE MANUELLE", r.guest_name,
          (r.admitted ? r.admitted + " personne(s) · " : "") + guestDetail(r), sessionEvent(r));
      }
      return;
    } catch (e) {
      if (!isNetworkError(e)) return mErr(e.message || "Entrée refusée.");
      setNet(false);
    }
  }
  // Hors ligne : même identifiant d'entrée (si le serveur l'a reçue malgré tout, la synchro la reconnaît)
  const list = lsGet(listKey(), null);
  const g = list && sel.h && list.guests.find((x) => x.h === sel.h);
  if (!g) return mErr("Pas de réseau et invité absent de la liste du téléphone. Actualisez la liste dès que le réseau revient.");
  if (g.r) return mErr("Pass ANNULÉ par l'organisateur.");
  const msess = curSession(list);
  if (hasSessions(list) && !msess) return mErr(noSessionReason(list));
  const mused = usedNow(list, g), left = g.s - mused;
  if (left <= 0) return mErr(msess ? "Déjà entré(e) pendant cette séance. S'il s'agit d'un retour, laissez entrer : rien à saisir."
                                   : `Pass COMPLET : ${g.u}/${g.s} déjà entré(s).`);
  if (count > left) return mErr(`Il ne reste que ${left} place(s) sur ce pass.`);
  let method = "identité vérifiée";
  if (last4) {
    if (!g.ph || !g.ps) return mErr("Cet invité n'a pas de numéro : cochez « identité vérifiée ».");
    let ok = false;
    try { ok = (await pbkdf2hex(last4, g.ps, list.phone4_iterations || 5000)) === g.ph; }
    catch (e) { return mErr("Vérification des chiffres impossible sur ce téléphone : contrôlez l'identité et cochez la case."); }
    if (!ok) return mErr("Les 4 derniers chiffres ne correspondent pas.");
    method = "4 derniers chiffres";
  }
  addUsed(list, g, count, msess && msess.id);
  lsSet(listKey(), list);
  const q = lsGet(queueKey(), []);
  if (!q.some((it) => it.uuid === sel.uuid)) {
    q.push({ uuid: sel.uuid, h: g.h, count, at: new Date().toISOString(), source: "manual", reason: `[${method}] ${reason}`,
             sid: msess ? msess.id : null });
    lsSet(queueKey(), q);
  }
  renderOfflineInfo();
  closeManual(false);
  showResult("ok", "ENTRÉE MANUELLE", g.n, count + " personne(s) · " + guestDetail({ table: g.t, category: g.c, seats: g.s, seats_used: mused + count }),
    (list.event && list.event.title ? list.event.title : "") + " · hors ligne" + (msess ? " · " + msess.label : ""));
}

function initOffline() {
  document.getElementById("offline-panel").classList.remove("hidden");
  purgeExpiredLists();
  renderOfflineInfo();
  refreshOfflineList(false);
  window.addEventListener("online", () => { setNet(true); syncQueue().then(() => refreshOfflineList(false)); });
  window.addEventListener("offline", () => { setNet(false); updateLocalStats(); });
  setInterval(syncQueue, 30000);
  setInterval(() => refreshOfflineList(false), 5 * 60000);
}

// ════════════════════════════════════════════════════════
// BILLETS HORS LIGNE (lot G) — liste d'empreintes SHA-256 des QR + file de synchro.
// En ligne d'abord (5 s) ; sans réseau, contrôle sur la liste du téléphone.
// ════════════════════════════════════════════════════════
const tlistKey = () => "goevent_offline_tlist:" + currentEventId;
const tqueueKey = () => "goevent_offline_tqueue:" + currentEventId;
function ticketDetail(r) {
  const parts = [];
  if (r.tier_name) parts.push(r.tier_name);
  if (r.per_ticket > 1) parts.push(r.per_ticket + " personnes");
  if (r.holder) parts.push("Pour : " + r.holder);
  if (r.invitation) parts.push("Invitation");   // lot K : billet de courtoisie
  return parts.join(" · ");
}
function markTicketLocal(ticketId) {
  const list = lsGet(tlistKey(), null);
  const t = ticketId && list && list.tickets.find((x) => x.i === ticketId);
  if (t && !t.u) { t.u = true; lsSet(tlistKey(), list); }
}
async function scanTicket() {
  try {
    // event_id : un billet d'un autre événement du même organisateur est refusé (lot I)
    const r = await withTimeout(btApi.post("/scan", { qr_data: lastScan.text, client_uuid: lastScan.uuid,
      event_id: currentEventId ? Number(currentEventId) : null }), ONLINE_TIMEOUT_MS);
    setNet(true);
    if (r && r.valid) {
      markTicketLocal(r.ticket_id);
      showResult("ok", r.duplicate ? "DÉJÀ ENREGISTRÉ" : "ACCÈS AUTORISÉ", r.name || "Client vérifié", ticketDetail(r), r.event || "Événement");
    }
  } catch (e) {
    if (isNetworkError(e)) { setNet(false); return scanTicketOffline(); }
    showResult("bad", "REFUSÉ", "Billet Invalide", "", "", e.message || e.detail || "Ce QR Code n'est pas reconnu.");
  }
}
async function scanTicketOffline() {
  const list = lsGet(tlistKey(), null);
  if (!list) {
    return showResult("bad", "HORS LIGNE", "Liste non disponible", "", "",
      "Pas de réseau et la liste hors ligne n'a pas été téléchargée. Reconnectez-vous puis « Actualiser la liste ».");
  }
  let h;
  try { h = await sha256hex(lastScan.text || ""); }
  catch (e) { return showResult("bad", "HORS LIGNE", "Contrôle impossible", "", "", "Navigateur non compatible avec le contrôle hors ligne."); }
  const label = (list.event && list.event.title ? list.event.title : "") + " · hors ligne";
  const t = list.tickets.find((x) => x.h === h);
  const heure = new Date(list.saved_at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  if (!t) return showResult("bad", "REFUSÉ", "Billet introuvable", "", label,
    "Absent de la liste du téléphone (" + heure + "). Billet acheté ou renvoyé depuis : vérifiez au retour du réseau.");
  const info = { tier_name: t.t, per_ticket: t.p, invitation: !!t.c };
  if (t.u) return showResult("bad", "REFUSÉ", t.n, ticketDetail(info), label, "Billet DÉJÀ UTILISÉ.");
  t.u = true;
  lsSet(tlistKey(), list);
  const q = lsGet(tqueueKey(), []);
  q.push({ uuid: lastScan.uuid, i: t.i, h, at: new Date().toISOString() });
  lsSet(tqueueKey(), q);
  renderTicketOffline();
  showResult("ok", "ACCÈS AUTORISÉ", t.n, ticketDetail(info), label);
}
let tsyncing = false;
async function syncTicketQueue() {
  if (tsyncing || !currentEventId) return;
  const q = lsGet(tqueueKey(), []);
  if (!q.length) return;
  tsyncing = true;
  try {
    const items = q.slice(0, 200).map((it) => ({ uuid: it.uuid, i: it.i, h: it.h, at: it.at }));
    const res = await withTimeout(btApi.post("/tickets/scan/sync", { device_id: deviceId(), items }), 15000);
    if (!res) return;
    const done = {};
    let conflicts = 0;
    res.results.forEach((r) => { done[r.uuid] = true; if (r.status === "conflict") conflicts++; });
    lsSet(tqueueKey(), lsGet(tqueueKey(), []).filter((it) => !done[it.uuid]));
    setNet(true);
    if (conflicts) btToast(`${conflicts} billet(s) déjà utilisé(s) sur un autre téléphone : signalé(s) à l'organisateur.`, "info");
  } catch (e) {
    if (isNetworkError(e)) setNet(false);
  } finally {
    tsyncing = false;
    renderTicketOffline();
  }
}
async function refreshTicketList(manual) {
  if (!currentEventId) return;
  try {
    await syncTicketQueue();
    const data = await withTimeout(btApi.get(`/tickets/offline/${currentEventId}`), 15000);
    if (!data) return;
    // Entrées encore en file (pas synchronisées) : restent « entrées » sur le téléphone
    const pending = {};
    lsGet(tqueueKey(), []).forEach((it) => { pending[it.i] = true; });
    data.tickets.forEach((t) => { if (pending[t.i]) t.u = true; });
    data.saved_at = Date.now();
    if (!lsSet(tlistKey(), data)) btToast("Stockage du téléphone plein : liste hors ligne non enregistrée.", "error");
    setNet(true);
    if (manual) btToast(`Liste hors ligne à jour (${data.tickets.length} billets).`, "success");
  } catch (e) {
    if (isNetworkError(e)) setNet(false);
    else if (manual) btToast(e.message || "Liste indisponible", "error");
  }
  renderTicketOffline();
}
function renderTicketOffline() {
  const list = lsGet(tlistKey(), null), q = lsGet(tqueueKey(), []);
  const info = document.getElementById("offline-info"), sync = document.getElementById("sync-info");
  if (info) info.textContent = list
    ? `Liste hors ligne : ${list.tickets.length} billets · ${new Date(list.saved_at).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}`
    : "Liste hors ligne : non téléchargée";
  if (sync) { sync.textContent = q.length ? `${q.length} entrée(s) à synchroniser` : ""; sync.classList.toggle("hidden", !q.length); }
  const offline = !navigator.onLine || document.getElementById("net-label").textContent.startsWith("Hors");
  if (offline && list) {
    const entered = list.tickets.filter((t) => t.u).length, expected = list.tickets.length;
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set("stat-entered", entered.toLocaleString("fr-FR"));
    set("stat-expected", expected.toLocaleString("fr-FR"));
    set("stat-remaining", Math.max(0, expected - entered).toLocaleString("fr-FR"));
    set("stat-rate", (expected ? Math.round(entered / expected * 100) : 0) + "%");
  }
}
function initTicketOffline() {
  document.getElementById("offline-panel").classList.remove("hidden");
  const manual = document.getElementById("btn-manual");
  if (manual) manual.classList.add("hidden");   // recherche par nom : invitations seulement
  purgeExpiredLists();
  renderTicketOffline();
  refreshTicketList(false);
  window.addEventListener("online", () => { setNet(true); syncTicketQueue().then(() => refreshTicketList(false)); });
  window.addEventListener("offline", () => { setNet(false); renderTicketOffline(); });
  setInterval(syncTicketQueue, 30000);
  setInterval(() => refreshTicketList(false), 5 * 60000);
}

function relancerScanner() {
  document.getElementById("scan-result").classList.add("hidden");
  document.getElementById("scan-result").classList.remove("flex");
  document.getElementById("count-picker").classList.add("hidden");
  document.getElementById("reentry-picker").classList.add("hidden");
  html5QrCode.resume();
  // Refresh immédiat des stats après scan (sans attendre les 30s)
  if (typeof loadScanStats === "function") loadScanStats();
  if (isPrivateEvent) syncQueue();
  else syncTicketQueue();
}
function onScanFailure(error) {
  // Cette fonction tourne en boucle tant qu'aucun QR code n'est trouvé.
  // On la laisse vide pour ne pas polluer la console du navigateur.
}

// ── ORGANISATEUR DANS LE SCANNER (lot I) ──
function estOrganisateur() {
  const u = btAuth.getUser() || {};
  return u.role === "organizer" || u.role === "organisation";
}
// « Quitter » d'un agent supprime son compte : pour l'organisateur, simple retour au tableau de bord
function preparerSortieOrganisateur() {
  const btn = document.querySelector('button[data-on-click="logoutAgent()"]');
  if (!btn) return;
  btn.className = "flex items-center gap-2 px-4 py-2 bg-gray-100 text-gray-700 rounded-xl font-bold text-sm hover:bg-gray-200 active:scale-95 transition-all shrink-0";
  btn.innerHTML = '<span class="material-symbols-outlined" style="font-size: 20px">arrow_back</span><span class="hidden sm:inline">Tableau de bord</span>';
}
function renderChoixEvenement(events, courant, titreCourant) {
  const box = document.getElementById("event-switch");
  const sel = document.getElementById("event-select");
  if (!box || !sel) return;
  const liste = events.slice();
  if (courant && !liste.some((e) => e.id === Number(courant))) liste.unshift({ id: Number(courant), title: titreCourant || "Événement", event_date: null });
  if (liste.length < 2) return;   // un seul événement : rien à choisir
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  sel.innerHTML = liste.map((e) => {
    const d = e.event_date ? new Date(e.event_date) : null;
    const quand = d ? " · " + d.toLocaleDateString("fr-FR", { day: "2-digit", month: "short" }) + " " + d.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" }) : "";
    return `<option value="${Number(e.id) || 0}"${Number(e.id) === Number(courant) ? " selected" : ""}>${esc(e.title)}${quand}</option>`;
  }).join("");
  box.classList.remove("hidden");
}
function changerEvenementScanner() {
  const id = parseInt(document.getElementById("event-select").value, 10);
  if (!id || id === Number(currentEventId)) return;
  if ((lsGet(queueKey(), []).length || lsGet(tqueueKey(), []).length) &&
      !confirm("Des entrées hors ligne de cet événement ne sont pas encore synchronisées. Changer quand même ? (elles restent sur le téléphone)")) {
    document.getElementById("event-select").value = String(currentEventId);
    return;
  }
  window.location.href = "scanner.html?event=" + id;
}

// 5. Permettre à l'Agent de finir sa journée
async function logoutAgent() {
  if (estOrganisateur()) {
    // Organisateur : on garde la liste hors ligne (il revient au scanner) ; pas de suppression de compte
    if ((lsGet(queueKey(), []).length || lsGet(tqueueKey(), []).length) &&
        !confirm("Des entrées hors ligne ne sont pas encore synchronisées. Quitter quand même ? (elles restent sur le téléphone)")) return;
    window.location.href = "organisation_dashboard.html";
    return;
  }
  const confirmed = confirm(
    "⚠️ ATTENTION\n\n" +
    "Quitter va SUPPRIMER DÉFINITIVEMENT votre compte agent.\n" +
    "Vous ne pourrez plus scanner avec ce compte.\n\n" +
    "Si l'événement n'est pas terminé, fermez simplement l'onglet (votre session reste active 24h).\n\n" +
    "Êtes-vous sûr de vouloir terminer définitivement ?"
  );
  if (!confirmed) return;
  clearInterval(statsRefreshInterval);
  
  const btn = document.querySelector('button[data-on-click="logoutAgent()"]');
  if (btn)
    btn.innerHTML =
      '<span class="material-symbols-outlined">hourglass_empty</span> Fermeture...';

  // On essaie la déconnexion serveur, mais on déconnecte LOCALEMENT quoi qu'il arrive
  try {
    await btApi.delete("/agent/delete-account");
  } catch (error) {
    // 🔧 Si le backend renvoie une erreur (ex: compte déjà désactivé),
    // on continue quand même la déconnexion locale
    console.warn("Backend logout warning:", error);
  }
  
  // Données d'invités stockées pour le hors ligne : effacées à la déconnexion
  try {
    if ((lsGet(queueKey(), []).length || lsGet(tqueueKey(), []).length) && !confirm("Des entrées hors ligne ne sont pas encore synchronisées. Quitter quand même ?")) return;
    Object.keys(localStorage).filter((k) => k.indexOf("goevent_offline_") === 0).forEach((k) => localStorage.removeItem(k));
  } catch (e) { /* stockage indisponible */ }
  // 🔒 TOUJOURS effacer le token et rediriger
  btAuth.logout();
  sessionStorage.clear();
  window.location.href = "login.html";
}

// Actions data-on-* de la page (docs/05, « Actions déclaratives »)
window.BT_ACTIONS_LAZY = Object.assign(window.BT_ACTIONS_LAZY || {}, {
  changerEvenementScanner: () => changerEvenementScanner,
  closeManual: () => closeManual, logoutAgent: () => logoutAgent, manualBack: () => manualBack, onManualInput: () => onManualInput, openManual: () => openManual, refreshOfflineList: () => refreshOfflineList, refuseReentry: () => refuseReentry, relancerScanner: () => relancerScanner, submitManual: () => submitManual,
});
