// Extrait de invitation.html (lot 7 : plus de script en ligne, CSP sans 'unsafe-inline').
(function () {
  "use strict";
  var host = location.hostname;
  var API = (host === "localhost" || host === "127.0.0.1") ? location.protocol + "//" + host + ":8000" : "https://api.goevent.africa";
  var m = location.pathname.match(/\/i\/([A-Za-z0-9_-]{20,64})/);
  var token = m ? m[1] : new URLSearchParams(location.search).get("t");
  var KEY = "goevent_pass:" + token;
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { var d = document.createElement("div"); d.textContent = s == null ? "" : String(s); return d.innerHTML; };
  // Médias : uniquement les images servies par l'API derrière le jeton (jamais d'URL externe :
  // l'IP des invités ne part chez aucun tiers). Autre valeur → pas d'image.
  var mediaUrl = function (u) { return (typeof u === "string" && u.indexOf("/invitations/pass/") === 0) ? API + u : ""; };
  var HEX = /^#[0-9a-fA-F]{6}$/;
  var hex = function (v, d) { return (typeof v === "string" && HEX.test(v)) ? v : d; };
  var num = function (v, lo, hi, d) { var n = Number(v); return isFinite(n) && v !== null && v !== "" ? Math.min(hi, Math.max(lo, n)) : d; };

  function qrDataUrl(text) {
    var q = qrcode(0, "H"); q.addData(text); q.make();
    var n = q.getModuleCount(), mg = 4, total = n + 2 * mg, cell = Math.max(4, Math.floor(600 / total));
    var c = document.createElement("canvas"); c.width = c.height = cell * total;
    var g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, c.width, c.height); g.fillStyle = "#000";
    for (var r = 0; r < n; r++) for (var k = 0; k < n; k++) if (q.isDark(r, k)) g.fillRect((k + mg) * cell, (r + mg) * cell, cell, cell);
    return c.toDataURL("image/png");
  }

  // Remplit la carte pass (QR). Le conteneur #pass est affiché par l'appelant.
  function fillPass(p, offline) {
    $("host").textContent = (p.host_label || "") + " vous invite";
    $("title").textContent = p.event_title || "";
    // Événement à séances : « 20 & 21 nov. 2026 · 7h00–16h00 » plutôt que la seule première date
    var when = p.dates_label || p.event_date_label;
    $("date").textContent = when ? "🗓 " + when : "";
    $("location").textContent = p.location ? "📍 " + p.location : "";
    $("guest").textContent = p.guest_name || "";
    $("seats").textContent = "Pass valable pour " + p.seats + " personne" + (p.seats > 1 ? "s" : "");
    // Catégorie en tête du pass (PARTICIPANT, JURY…) : lisible d'un coup d'œil à l'entrée
    $("label").textContent = p.category || "";
    $("label").classList.toggle("hidden", !p.category);
    var chips = $("chips"); chips.innerHTML = "";
    [p.table ? "Table " + p.table : null].forEach(function (t) {
      if (!t) return; var s = document.createElement("span"); s.className = "chip"; s.textContent = t; chips.appendChild(s);
    });
    var banner = $("banner"), noQr = false; banner.className = "banner hidden";
    var msg = null, cls = "ok";
    if (p.status === "partial") { msg = p.seats_used + " personne(s) sur " + p.seats + " déjà entrée(s). Le pass reste valable pour les autres."; cls = "warn"; }
    else if (p.status === "complete" && p.multi_session) { msg = "Déjà entré(e) pendant cette séance. Votre pass reste valable pour les séances suivantes."; cls = "ok"; }
    else if (p.status === "complete") { msg = "Pass déjà utilisé : " + p.seats_used + "/" + p.seats + " personne(s) entrée(s)."; cls = "warn"; }
    else if (p.status === "revoked") { msg = "Ce pass a été annulé par l'organisateur."; cls = "bad"; noQr = true; }
    else if (p.status === "cancelled") { msg = "Cet événement a été annulé."; cls = "bad"; noQr = true; }
    else if (p.status === "inactive") { msg = "Votre invitation est en cours de préparation. Revenez sur ce lien un peu plus tard."; cls = "warn"; noQr = true; }
    if (msg) { banner.textContent = msg; banner.className = "banner " + cls; }
    $("qr-box").classList.toggle("hidden", noQr);
    $("hint").classList.toggle("hidden", noQr);
    if (!noQr && typeof qrcode === "function") $("qr").src = qrDataUrl(p.pass_url);
    $("btn-cal").href = API + "/invitations/pass/" + encodeURIComponent(token) + "/calendar.ics";
    if (p.location) $("btn-map").href = "https://www.google.com/maps/search/?api=1&query=" + encodeURIComponent(p.location);
    else $("btn-map").classList.add("hidden");
    $("offline").classList.toggle("hidden", !offline);
    return noQr;
  }

  var SERIF = { "Fraunces": 1, "Cormorant Garamond": 1, "Playfair Display": 1, "Marcellus": 1 };
  function fontStack(n) {
    return SERIF[n] ? '"' + n + '", Georgia, "Times New Roman", serif'
                    : '"' + n + '", system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  }
  // Texte posé sur l'accent (enveloppe, bouton) : blanc ou la couleur du skin la plus contrastée
  function _lum(h) {
    var v = [1, 3, 5].map(function (i) { var x = parseInt(h.substr(i, 2), 16) / 255; return x <= .03928 ? x / 12.92 : Math.pow((x + .055) / 1.055, 2.4); });
    return .2126 * v[0] + .7152 * v[1] + .0722 * v[2];
  }
  function onColor(bg, extra) {
    var lb = _lum(bg), best = "#ffffff", bc = 0;
    ["#ffffff"].concat(extra || []).forEach(function (c) { var l = _lum(c), r = (Math.max(l, lb) + .05) / (Math.min(l, lb) + .05); if (r > bc) { bc = r; best = c; } });
    return best;
  }

  function applySkin(skin) {
    var c = skin.couleurs || {}, pol = skin.polices || {}, r = document.documentElement.style;
    r.setProperty("--d-fond", hex(c.fond, "#f3f4f1"));
    r.setProperty("--d-accent", hex(c.accent, "#00502c"));
    r.setProperty("--d-accentD", hex(c.accentD, hex(c.accent, "#006b3c")));
    r.setProperty("--d-clair", hex(c.clair, "#ffffff"));
    r.setProperty("--d-texte", hex(c.texte, "#111827"));
    r.setProperty("--d-muted", hex(c.muted, "#6b7280"));
    r.setProperty("--d-titre", fontStack(SERIF[pol.titre] ? pol.titre : "Plus Jakarta Sans"));
    var orn = skin.ornements || {}, acc = hex(c.accent, "#00502c");
    r.setProperty("--d-hl", hex(c.highlight, acc));
    r.setProperty("--d-acc2", hex(c.accent2, hex(c.accentD, acc)));
    r.setProperty("--d-sage", hex(orn.sage, "#8a9a7b"));
    r.setProperty("--d-onacc", onColor(acc, [hex(c.fond, "#f3f4f1"), hex(c.texte, "#111827")]));
    document.body.classList.add("design");
    var meta = document.querySelector('meta[name="theme-color"]'); if (meta) meta.content = hex(c.accent, "#00502c");
  }

  function el(html) { var d = document.createElement("div"); d.innerHTML = html; return d.firstElementChild; }

  // ── Fragments de contenu réutilisés par les cadres familiaux ──
  function _f(p) { return p.design.fiche || {}; }
  function _photo(p) { return p.design.photo_url ? mediaUrl(p.design.photo_url) : ""; }
  function _names(p) { return esc(_f(p).display_names || p.event_title); }
  function _eye(p) { var e = _f(p).eyebrow; return e ? '<div class="eyebrow">' + esc(e) + '</div>' : ""; }
  function _verset(p) { var f = _f(p); return f.verset ? '<div class="verset">« ' + esc(f.verset) + ' »' + (f.reference ? '<span class="ref">' + esc(f.reference) + '</span>' : "") + '</div>' : ""; }
  function _texts(p) { var f = _f(p), o = ""; ["intro", "body", "closing"].forEach(function (k) { if (f[k]) o += '<p class="txt">' + esc(f[k]) + '</p>'; }); return o; }
  // Date et lieu : présentation propre à chaque cadre familial (sinon : 🗓 / 📍 empilés)
  var DL_STYLE = { b1: "cal", b6: "cal", b2: "tk", b9: "tk", b3: "orn", b10: "orn", b8: "big", b4: "chips", b5: "chips", b7: "orn" };
  var PG_STYLE = { b1: "tl", b5: "tl", b6: "cards", b4: "cards", b7: "cards", b3: "orn", b10: "orn", b8: "num", b2: "list", b9: "list" };
  function _parts(p) {   // jour / mois / jour de semaine à l'heure de Bangui (événement d'un seul jour)
    if (!p.event_date || p.multi_session) return null;
    try {
      var d = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(p.event_date) ? p.event_date : p.event_date + "Z"), o = { timeZone: "Africa/Bangui" };
      return { d: d.toLocaleDateString("fr-FR", Object.assign({ day: "numeric" }, o)), m: d.toLocaleDateString("fr-FR", Object.assign({ month: "short" }, o)).replace(".", ""),
               w: d.toLocaleDateString("fr-FR", Object.assign({ weekday: "long" }, o)), y: d.toLocaleDateString("fr-FR", Object.assign({ year: "numeric" }, o)),
               mm: d.toLocaleDateString("fr-FR", Object.assign({ month: "2-digit" }, o)), dd: d.toLocaleDateString("fr-FR", Object.assign({ day: "2-digit" }, o)),
               h: d.toLocaleTimeString("fr-FR", Object.assign({ hour: "2-digit", minute: "2-digit" }, o)).replace(":", "h") };
    } catch (e) { return null; }
  }
  function _dl(p) {
    var f = _f(p), w = f.date_label || p.dates_label || p.event_date_label, l = f.lieu || p.location, st = DL_STYLE[p.design.cadre], x = _parts(p);
    if (!w && !l) return "";
    if (st === "cal" && x) return '<div class="dl-cal"><div class="leaf"><div class="m">' + esc(x.m) + '</div><div class="d">' + esc(x.d) + '</div><div class="w">' + esc(x.w) + '</div></div>'
      + '<div class="info">' + esc(f.date_label || ("à " + x.h)) + (l ? '<br>📍 ' + esc(l) : '') + '</div></div>';
    if (st === "tk") return '<div class="dl-tk"><div><div class="k">Quand</div><div class="v">' + esc(w || "") + '</div></div><div><div class="k">Où</div><div class="v">' + esc(l || "") + '</div></div></div>';
    if (st === "orn") return '<div class="dl-orn"><div class="o">✦ ✦ ✦</div>' + (w ? '<div class="dt">' + esc(w) + '</div>' : '') + (l ? '<div class="lc">' + esc(l) + '</div>' : '') + '<div class="o">✦ ✦ ✦</div></div>';
    if (st === "big" && x) return '<div class="dl-big"><div class="n">' + esc(x.dd + " · " + x.mm + " · " + x.y) + '</div><div class="lc">' + esc((f.date_label ? f.date_label + " · " : "") + (l || "")) + '</div></div>';
    if (st === "chips") return '<div class="dl-chips">' + (w ? '<span>🗓 ' + esc(w) + '</span>' : '') + (l ? '<span>📍 ' + esc(l) + '</span>' : '') + '</div>';
    var o = ""; if (w) o += '<div class="when">🗓 ' + esc(w) + '</div>'; if (l) o += '<div class="where">📍 ' + esc(l) + '</div>'; return o;
  }
  function _imgdiv(p, cls) {
    var u = _photo(p);
    if (!u) return '<div class="' + cls + ' ph-empty"></div>';
    var c = p.design.photo_crop || {};
    var x = num(c.x, 0, 100, 50), y = num(c.y, 0, 100, 28), z = num(c.zoom, 1, 3, 1);   // nombres bornés (injectés dans style)
    var st = ' style="--ph-pos:' + x + '% ' + y + '%;--ph-zoom:' + z + '"';
    return '<div class="' + cls + '"' + st + '><img src="' + esc(u) + '" alt=""></div>';
  }

  // ── 10 structures familiales distinctes (chaque cadre a sa mise en page) ──
  var FP_FAM = {
    b1: function (p) { return '<div class="fp card fp-b1">' + _imgdiv(p, "b1-ph") + '<div class="b1-band"></div><div class="fp-in">' + _eye(p) + '<div class="names">' + _names(p) + '</div>' + _verset(p) + _texts(p) + _dl(p) + '</div></div>'; },
    b2: function (p) { return '<div class="fp card fp-b2"><div class="fp-in">' + _eye(p) + '<div class="b2-frame">' + _imgdiv(p, "b2-ph") + '</div><div class="names">' + _names(p) + '</div>' + _verset(p) + _texts(p) + _dl(p) + '</div></div>'; },
    b3: function (p) { return '<div class="fp card fp-b3"><div class="b3-frame"><div class="fp-in">' + _imgdiv(p, "b3-ph") + _eye(p) + '<div class="names">' + _names(p) + '</div>' + _verset(p) + _texts(p) + _dl(p) + '</div></div></div>'; },
    b4: function (p) { var u = _photo(p); return '<div class="fp card fp-b4"' + (u ? ' style="background-image:linear-gradient(to top,rgba(0,0,0,.78),rgba(0,0,0,.05) 55%,rgba(0,0,0,.4)),url(\'' + esc(u) + '\')"' : '') + '><div class="b4-in">' + _eye(p) + '<div class="names">' + _names(p) + '</div>' + _dl(p) + '</div></div>'; },
    b5: function (p) { return '<div class="fp card fp-b5">' + _imgdiv(p, "b5-ph") + '<div class="b5-card">' + _eye(p) + '<div class="names">' + _names(p) + '</div>' + _verset(p) + _texts(p) + _dl(p) + '</div></div>'; },
    b6: function (p) { return '<div class="fp card fp-b6"><div class="fp-in"><div class="b6-med">' + _imgdiv(p, "b6-ph") + '<span class="b6-ring"></span></div>' + _eye(p) + '<div class="names">' + _names(p) + '</div>' + _verset(p) + _texts(p) + _dl(p) + '</div></div>'; },
    b7: function (p) { return '<div class="fp card fp-b7"><div class="fp-in"><div class="b7-pola">' + _imgdiv(p, "b7-ph") + '<div class="b7-cap">' + _names(p) + '</div></div>' + _eye(p) + _verset(p) + _texts(p) + _dl(p) + '</div></div>'; },
    b8: function (p) { return '<div class="fp card fp-b8"><div class="fp-in"><div class="b8-vign">' + _imgdiv(p, "b8-ph") + '</div>' + _eye(p) + '<div class="names b8-names">' + _names(p) + '</div>' + _verset(p) + _texts(p) + _dl(p) + '</div></div>'; },
    b9: function (p) { return '<div class="fp card fp-b9"><div class="b9-mast"><span>Faire-part</span><span>' + esc(String(p.event_date || "").slice(0, 4)) + '</span></div>' + _imgdiv(p, "b9-ph") + '<div class="fp-in">' + _eye(p) + '<div class="names">' + _names(p) + '</div>' + _verset(p) + _texts(p) + _dl(p) + '</div></div>'; },
    b10: function (p) { return '<div class="fp card fp-b10"><div class="fp-in"><div class="b10-hex">' + _imgdiv(p, "b10-ph") + '</div><div class="b10-deco"></div>' + _eye(p) + '<div class="names">' + _names(p) + '</div>' + _verset(p) + _texts(p) + _dl(p) + '</div></div>'; }
  };

  // ── Fragments corporate réutilisés ──
  function _cLogo(p) { var u = mediaUrl(p.design.logo_url); return u ? '<img class="logo" src="' + esc(u) + '" alt="">' : ""; }
  function _cOrg(p) { var o = _f(p).organisateur; return o ? '<div class="eyebrow">' + esc(o) + '</div>' : ""; }
  function _cTitle(p) { return '<div class="titre">' + esc(_f(p).titre || p.event_title) + '</div>'; }
  function _cSub(p) { var s = _f(p).sous_titre; return s ? '<div class="sous">' + esc(s) + '</div>' : ""; }
  function _cDL(p) { var f = _f(p), w = f.date_label || p.dates_label || p.event_date_label, l = f.lieu || p.location, o = ""; if (w) o += '<div class="when">🗓 ' + esc(w) + '</div>'; if (l) o += '<div class="where">📍 ' + esc(l) + '</div>'; return o; }
  function _cSpk(p, max, cls) {
    var f = _f(p); if (!f.intervenants || !f.intervenants.length) return "";
    var sp = ['<div class="' + (cls || "spk") + '">'];
    f.intervenants.slice(0, max || 6).forEach(function (s) {
      var ph = mediaUrl(s.photo);
      var ini = String(s.nom || "").trim().split(/\s+/).map(function (w) { return w.charAt(0); }).join("").slice(0, 2).toUpperCase();
      sp.push('<div class="s"><div class="av">' + (ph ? '<img src="' + esc(ph) + '" alt="">' : '<span class="ini">' + esc(ini) + '</span>') + '</div>'
        + '<div class="nm">' + esc(s.nom || "") + '</div>'
        + (s.role ? '<div class="ro">' + esc(s.role) + '</div>' : "")
        + (s.societe ? '<div class="co">' + esc(s.societe) + '</div>' : "") + '</div>');
    });
    sp.push('</div>'); return sp.join("");
  }
  function _cSpon(p) {
    var f = _f(p); if (!f.sponsors || !f.sponsors.length) return "";
    var o = ['<div class="spon"><div class="spon-t">Avec le soutien de</div><div class="spon-row">'];
    f.sponsors.slice(0, 10).forEach(function (s) {
      var lg = mediaUrl(s.logo);
      o.push('<span class="spon-i' + (lg ? ' lg' : '') + '">' + (lg ? '<img src="' + esc(lg) + '" alt="">' : esc(s.nom || "")) + '</span>');
    });
    o.push('</div></div>'); return o.join("");
  }
  function _cSess(p, max, numbered) {
    var f = _f(p); if (!f.sessions || !f.sessions.length) return "";
    var o = ['<div class="agenda' + (numbered ? ' agenda-num' : '') + '">'], n = 0;
    f.sessions.slice(0, max || 14).forEach(function (s) {
      n++;
      o.push('<div class="ag-row">'
        + '<span class="ag-h">' + esc(numbered ? String(n) : (s.heure || "")) + '</span>'
        + '<span class="ag-b"><b>' + esc(s.titre || "") + '</b>'
        + (s.intervenant ? '<i>' + esc(s.intervenant) + '</i>' : "") + '</span></div>');
    });
    o.push('</div>'); return o.join("");
  }

  // ── 10 structures corporate distinctes ──
  var FP_CORP = {
    c1: function (p) { return '<div class="fp card corp fp-c1"><div class="c1-bar"></div><div class="fp-in">' + _cLogo(p) + _cOrg(p) + _cTitle(p) + _cSub(p) + _cDL(p) + _cSpk(p, 6) + _cSpon(p) + '</div></div>'; },
    c2: function (p) { var cat = p.category || "Participant"; return '<div class="fp card corp fp-c2"><div class="fp-in">' + _cLogo(p) + _cOrg(p) + _cTitle(p) + _cSub(p) + _cDL(p) + '<div class="c2-acc" style="--cat:' + catColor(p) + '"><div class="c2-acc-k">Accréditation</div><div class="c2-acc-c">' + esc(cat) + '</div><div class="c2-acc-n">' + esc(p.guest_name || "") + '</div></div>' + (_f(p).consignes ? '<div class="c2-cons">' + esc(_f(p).consignes) + '</div>' : '') + '</div></div>'; },
    c3: function (p) { return '<div class="fp card corp fp-c3"><div class="c3-panel"><div class="c3-tag">Lancement</div>' + _cLogo(p) + _cTitle(p) + _cSub(p) + '</div><div class="fp-in">' + _cOrg(p) + _cDL(p) + '</div></div>'; },
    c4: function (p) { return '<div class="fp card corp fp-c4"><div class="fp-in">' + _cLogo(p) + '<div class="c4-eye">' + esc(_f(p).organisateur || "Soirée de gala") + '</div><div class="c4-rule"></div>' + _cTitle(p) + _cSub(p) + '<div class="c4-rule"></div>' + _cDL(p) + '</div></div>'; },
    c5: function (p) { var fo = _f(p).formule; return '<div class="fp card corp fp-c5"><div class="fp-in">' + _cLogo(p) + _cOrg(p) + '<div class="c5-rule"></div>' + (fo ? '<div class="c5-form">' + esc(fo) + '</div>' : '') + _cTitle(p) + _cSub(p) + '<div class="c5-rule"></div>' + _cDL(p) + _cDeroule(p) + '</div></div>'; },
    c6: function (p) { return '<div class="fp card corp fp-c6"><div class="c6-head">' + _cLogo(p) + _cOrg(p) + _cTitle(p) + _cSub(p) + _cDL(p) + '</div><div class="fp-in"><div class="c6-lbl">Programme de la journée</div>' + _cSess(p, 14) + '</div></div>'; },
    c7: function (p) { return '<div class="fp card corp fp-c7"><div class="fp-in">' + _cOrg(p) + _cTitle(p) + '<div class="c7-lbl">Nos intervenants</div>' + _cSpk(p, 6, "spk spk-grid") + _cSub(p) + _cDL(p) + '</div></div>'; },
    c8: function (p) { return '<div class="fp card corp fp-c8"><div class="fp-in">' + _cLogo(p) + '<div class="c8-rule"></div>' + _cOrg(p) + _cTitle(p) + _cSub(p) + '<div class="c8-rule"></div>' + _cDL(p) + '</div></div>'; },
    c9: function (p) { return '<div class="fp card corp fp-c9"><div class="c9-hall"><div class="c9-tag">Salon · Expo</div>' + _cLogo(p) + _cTitle(p) + '</div><div class="fp-in">' + _cSub(p) + _cDL(p) + _cSpon(p) + '</div></div>'; },
    c10: function (p) { return '<div class="fp card corp fp-c10"><div class="fp-in">' + _cLogo(p) + '<div class="c10-tag">Atelier · Formation</div>' + _cTitle(p) + _cSub(p) + _cDL(p) + '<div class="c10-lbl">Au programme</div>' + _cSess(p, 12, true) + '</div></div>'; }
  };

  // Couleur d'accréditation selon la catégorie de l'invité (valeurs fixes : jamais de couleur saisie)
  // Couleur de catégorie (accréditation, badge, bandeau du pass) : calculée par l'API
  // (core/inv_design.category_style, source unique) ; à défaut, l'accent du gabarit.
  function catHex(p) { var c = p.design && p.design.cat; return (c && HEX.test(c.color || "")) ? c.color : null; }
  function catColor(p) { return catHex(p) || "var(--d-accent)"; }
  function isOfficial(p) { return !!(p.design && p.design.famille === "corporate" && p.design.cat && p.design.cat.official === true); }
  // Déroulé protocolaire (c5) : sessions numérotées, personnalité en dessous
  function _cDeroule(p) {
    var f = _f(p); if (!f.sessions || !f.sessions.length) return "";
    return '<div class="c5-der"><div class="c5-der-t">Déroulé protocolaire</div>' + f.sessions.slice(0, 14).map(function (s, i) {
      return '<div class="c5-step"><span class="c5-n">' + (i + 1) + '</span><span>' + (s.heure ? '<span class="h">' + esc(s.heure) + '</span>' : '')
        + '<b>' + esc(s.titre || "") + '</b>' + (s.intervenant ? '<i>' + esc(s.intervenant) + '</i>' : '') + '</span></div>';
    }).join("") + '</div>';
  }

  function fpCorporate(p) {   // fallback générique (cadre inconnu)
    return '<div class="fp card corp fp-c1"><div class="c1-bar"></div><div class="fp-in">'
      + _cLogo(p) + _cOrg(p) + _cTitle(p) + _cSub(p) + _cDL(p) + _cSpk(p, 6) + _cSpon(p) + '</div></div>';
  }

  function renderFairePart(p) {
    if (p.design.famille === "corporate") return (FP_CORP[p.design.cadre] || fpCorporate)(p);
    return (FP_FAM[p.design.cadre] || FP_FAM.b1)(p);
  }

  // Infos pratiques : tenue (+ couleurs), contact de la famille / de l'organisateur, cadeaux
  function renderInfos(p) {
    var f = _f(p), rows = [];
    var cols = (Array.isArray(f.tenue_couleurs) ? f.tenue_couleurs : []).filter(function (c) { return HEX.test(c); }).slice(0, 3);
    if (f.tenue || cols.length) rows.push(['Tenue', esc(f.tenue || "") + (cols.length ? '<div>' + cols.map(function (c) { return '<span class="dot" style="background:' + c + '"></span>'; }).join("") + '</div>' : "")]);
    var tel = String(f.contact_tel || "").replace(/[^0-9]/g, "");
    if (f.contact_nom || tel.length >= 8) rows.push(['Contact', esc(f.contact_nom || "") + (tel.length >= 8
      ? '<div><a class="act" href="https://wa.me/' + tel + '" target="_blank" rel="noopener noreferrer">WhatsApp</a><a class="act alt" href="tel:+' + tel + '">Appeler</a></div>' : "")]);
    if (f.cadeaux) rows.push(['Cadeaux', '<span class="multi">' + esc(f.cadeaux) + '</span>']);
    if (!rows.length) return "";
    return '<div class="prog infos card"><div class="prog-t">Infos pratiques</div>' + rows.map(function (r) {
      return '<div class="row"><div class="tm">' + r[0] + '</div><div class="lb" style="font-weight:600">' + r[1] + '</div></div>';
    }).join("") + '</div>';
  }

  function renderProgramme(p) {
    var d = p.design, f = d.fiche || {}, corp = d.famille === "corporate";
    var list = corp ? (f.sessions || []) : (f.programme || []);
    if (!d.scenes || !d.scenes.programme || !list.length) return "";
    if (corp && (d.cadre === "c5" || d.cadre === "c6" || d.cadre === "c10")) return "";   // déroulé / agenda déjà dans le faire-part
    var st = corp ? "list" : (PG_STYLE[d.cadre] || "list"), rows = ['<div class="prog-t">Programme</div>'];
    var item = function (it) { return { tm: it.heure || "", lb: corp ? (it.titre || "") : (it.label || ""), ds: corp ? (it.intervenant || "") : (it.desc || "") }; };
    if (st === "cards") {
      rows.push('<div class="grid">' + list.map(function (it) { var x = item(it);
        return '<div class="it"><div class="tm">' + esc(x.tm) + '</div><div class="lb">' + esc(x.lb) + '</div>' + (x.ds ? '<div class="ds">' + esc(x.ds) + '</div>' : '') + '</div>'; }).join("") + '</div>');
    } else if (st === "orn") {
      list.forEach(function (it) { var x = item(it);
        rows.push('<div class="it"><div class="tm">' + esc(x.tm) + '</div><div class="lb">' + esc(x.lb) + '</div>' + (x.ds ? '<div class="ds">' + esc(x.ds) + '</div>' : '') + '</div>'); });
    } else if (st === "num") {
      list.forEach(function (it, i) { var x = item(it);
        rows.push('<div class="row"><div class="tm">' + (i + 1) + '</div><div>' + (x.tm ? '<div class="hr">' + esc(x.tm) + '</div>' : '') + '<div class="lb">' + esc(x.lb) + '</div>'
          + (x.ds ? '<div class="ds">' + esc(x.ds) + '</div>' : '') + '</div></div>'); });
    } else {
      list.forEach(function (it) { var x = item(it);
        rows.push('<div class="row"><div class="tm">' + esc(x.tm) + '</div><div><div class="lb">' + esc(x.lb) + '</div>'
          + (x.ds ? '<div class="ds">' + esc(x.ds) + '</div>' : '') + '</div></div>'); });
    }
    return '<div class="prog card' + (st !== "list" ? " pg-" + st : "") + '">' + rows.join('') + '</div>';
  }

  // Monogramme du cachet : « Awa & Léon » → « A&L » ; un seul nom → son initiale ; sinon ✦
  function monogram(t) {
    var parts = String(t || "").split(/\s*(?:&|\+|\bet\b)\s*/i).filter(Boolean), L = /[A-Za-zÀ-ÖØ-öø-ÿ]/;
    var ini = parts.slice(0, 2).map(function (x) { var m = x.trim().match(L); return m ? m[0].toUpperCase() : ""; }).filter(Boolean);
    return ini.length === 2 ? ini[0] + "&" + ini[1] : (ini[0] || "✦");
  }
  var SAGE_SVG = '<svg class="sg" viewBox="0 0 80 80" aria-hidden="true"><path d="M10 74 C 30 54, 48 34, 74 8" stroke-width="1.6" fill="none"/>'
    + [[22, 58, -70], [30, 66, 10], [38, 44, -75], [46, 52, 5], [54, 30, -80], [62, 38, 0], [68, 18, -60]].map(function (e) {
        return '<ellipse cx="' + e[0] + '" cy="' + e[1] + '" rx="9" ry="4" opacity=".8" transform="rotate(' + e[2] + ' ' + e[0] + ' ' + e[1] + ')"/>'; }).join("") + '</svg>';
  var WREATH_SVG = (function () {
    var o = '<svg viewBox="0 0 60 60" aria-hidden="true"><circle class="c" cx="30" cy="30" r="24" fill="none" stroke-width="1.2"/>';
    for (var a = 20; a < 360; a += 40) { var x = (30 + 24 * Math.cos(a * Math.PI / 180)).toFixed(1), y = (30 + 24 * Math.sin(a * Math.PI / 180)).toFixed(1);
      o += '<ellipse cx="' + x + '" cy="' + y + '" rx="4.2" ry="2" opacity=".85" transform="rotate(' + (a + 90) + ' ' + x + ' ' + y + ')"/>'; }
    return o + '<circle class="f" cx="30" cy="6" r="3"/><circle class="f" cx="30" cy="54" r="3"/></svg>';
  })();

  // Contenu du billet selon le cadre (motif repris du faire-part). Tout texte passe par esc().
  function letterHtml(p, mono) {
    var d = p.design, f = d.fiche || {}, corp = d.famille === "corporate", c = d.cadre, x = _parts(p);
    var title = corp ? (f.titre || p.event_title) : (f.display_names || p.event_title);
    var eyeT = corp ? (f.organisateur || "") : (f.eyebrow || "");
    var date = f.date_label || p.dates_label || p.event_date_label || "";
    var first = (p.guest_name || "").trim().split(/\s+/)[0] || "";
    var forT = /^[A-Za-zÀ-ÖØ-öø-ÿ'’-]{2,}$/.test(first) ? "Pour " + first : "";
    var eye = eyeT ? '<div class="eye">' + esc(eyeT) + '</div>' : "";
    var nm = '<div class="nm' + (String(title || "").length > 22 ? " long" : "") + '">' + esc(title) + '</div>', r = '<div class="rule"></div>';
    var dt = date ? '<div class="dt">' + esc(date) + '</div>' : "", fo = forT ? '<div class="for">' + esc(forT) + '</div>' : "";
    if (c === "b1") return '<div class="orn">❖</div>' + eye + nm + r + dt + fo;
    if (c === "b2") return eye + nm + r + '<div class="ed"><span>' + esc(x ? x.dd + " · " + x.mm + " · " + x.y : date) + '</span><span>' + esc(forT) + '</span></div>';
    if (c === "b3") return '<div class="arch"></div>' + eye + nm + '<div class="star">✦ ✦ ✦</div>' + dt + fo;
    if (c === "b5") return SAGE_SVG + eye + nm + r + dt + fo;
    if (c === "b6") return '<div class="wr">' + WREATH_SVG + '<b>' + esc(mono) + '</b></div>' + nm + r + dt + fo;
    if (c === "b7") return '<div class="tape"></div>' + eye + nm + r + dt + fo;
    if (c === "b8") return (x ? '<div class="wm">' + esc(x.dd + "." + x.mm) + '</div>' : "") + eye + nm + r + dt + fo;
    if (c === "b9") return '<div class="mast"><span>FAIRE-PART</span><span>' + esc(String(p.event_date || "").slice(0, 4)) + '</span></div>' + eye + nm + r + dt + fo;
    if (c === "b10") return '<div class="fan"></div><div class="cn a"></div><div class="cn b"></div><div class="cn c"></div><div class="cn d"></div>' + eye + nm + r + dt + fo;
    return eye + nm + r + dt + fo;
  }

  // Ouverture selon le cadre et l'invité : enveloppe (familial), enveloppe officielle (c4 c5 et
  // invités officiels), badge (c1 c2 c3 c7 c9) ; rien ailleurs.
  var BADGE_CADRES = { c1: 1, c2: 1, c3: 1, c7: 1, c9: 1 }, OFFICIAL_CADRES = { c4: 1, c5: 1 };
  function openingKind(p) {
    var d = p.design;
    if (!d.enveloppe) return null;
    if (d.famille !== "corporate") return "env";
    if (OFFICIAL_CADRES[d.cadre] || (BADGE_CADRES[d.cadre] && isOfficial(p))) return "official";
    return BADGE_CADRES[d.cadre] ? "badge" : null;
  }
  // Initiales d'une organisation : « AXION Group » → AG, « Ministère du Numérique » → MN
  var STOP = { de: 1, du: 1, des: 1, la: 1, le: 1, les: 1, et: 1, pour: 1, aux: 1, au: 1, the: 1, of: 1, and: 1 };
  function orgInitials(t) {
    var w = String(t || "").replace(/\b[ldLD]['’]/g, "").split(/[\s\-]+/).filter(function (x) { return x && !STOP[x.toLowerCase()]; });
    var ini = w.slice(0, 2).map(function (x) { var m = x.match(/[A-Za-zÀ-ÖØ-öø-ÿ]/); return m ? m[0].toUpperCase() : ""; }).join("");
    return ini || "✦";
  }
  function shortDate(p) { var x = _parts(p); return x ? x.d + " " + x.m + " " + x.y : (p.dates_label || ""); }
  function cartonHtml(p, mono) {
    var d = p.design, f = d.fiche || {}, logo = mediaUrl(d.logo_url), org = f.organisateur || p.host_label || "";
    var title = f.titre || p.event_title || "", date = f.date_label || p.dates_label || p.event_date_label || "", who = (p.guest_name || "").trim();
    return '<div class="lg">' + (logo ? '<img src="' + esc(logo) + '" alt="">' : esc(mono)) + '</div>'
      + (org ? '<div class="org">' + esc(org) + '</div>' : "")
      + '<div class="fo">' + esc(f.formule || "a l'honneur de vous convier à") + '</div>'
      + '<div class="ti' + (title.length > 30 ? " long" : "") + '">' + esc(title) + '</div><div class="gr"></div>'
      + (date ? '<div class="dt">' + esc(date) + '</div>' : "")
      + '<div class="pp">Carton personnel' + (who ? " · " + esc(who) : "") + '</div>';
  }

  function openEnvelope(p, official) {
    var d = p.design, f = d.fiche || {}, corp = d.famille === "corporate";
    var mono = official ? orgInitials(f.organisateur || p.host_label || p.event_title)
                        : monogram(corp ? (f.organisateur || p.event_title) : (f.display_names || p.event_title));
    var who = (p.guest_name || "").trim(), env = $("env"), from = official ? (f.organisateur || p.host_label) : p.host_label;
    if (official) {   // or lisible : clair sur fond sombre, plus soutenu sur fond clair
      var cl = ((d.skin || {}).couleurs || {}).clair;
      env.style.setProperty("--o-gold", _lum(hex(cl, "#ffffff")) < .2 ? "#c9a860" : "#a8843f");
    }
    env.className = "hidden";
    env.innerHTML = '<div class="env-wrap"><div class="' + (official ? "" : "env-idle") + '"><div class="env' + (official ? " official" : "") + '" id="env-card" role="button" tabindex="0" aria-label="Ouvrir l\'invitation">'
      + '<div class="back"></div>'
      + '<div class="letter ' + (official ? "m-off" : "m-" + esc(d.cadre)) + '">' + (official ? cartonHtml(p, mono) : letterHtml(p, mono)) + '</div>'
      + '<div class="pk"><i class="b"></i><i class="l"></i><i class="r"></i></div>' + (official ? '<div class="ofr"></div>' : "")
      + (who ? '<div class="who' + (who.length > 22 ? " long" : "") + '">' + (official ? '<span class="k">À l\'attention de</span>' : "") + esc(who) + '</div>' : "")
      + (from ? '<div class="from">' + (official ? "" : "De la part de ") + esc(from) + '</div>' : "")
      + '<div class="flap">' + (official ? '<svg viewBox="0 0 320 119" preserveAspectRatio="none" aria-hidden="true"><path d="M0 0 L160 119 L320 0" fill="none" stroke-width="2"/></svg>' : "") + '</div>'
      + '<div class="seal">' + esc(mono) + '</div>'
      + '<div class="env-hint">Touchez pour ouvrir</div></div></div></div>';
    var sc = Math.min(1, (window.innerWidth - 24) / 320);          // petits écrans : on réduit le tout
    if (sc < 1) env.firstChild.style.transform = "scale(" + sc.toFixed(3) + ")";
    env.classList.remove("hidden");
    var step = 0, t = null;
    function done() { env.classList.add("hidden"); env.innerHTML = ""; }
    function tap() {
      if (step === 0) {                                             // 1er toucher : ouverture
        step = 1; env.classList.add("go");
        try { localStorage.setItem("goevent_env:" + token, "1"); } catch (e) {}   // vue = ouverte, pas affichée
        t = setTimeout(done, 3200);
      } else if (step === 1) {                                      // 2e toucher : passer
        step = 2; clearTimeout(t); env.classList.add("skip"); setTimeout(done, 260);
      }
    }
    env.addEventListener("click", tap);
    $("env-card").addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); tap(); } });
  }

  // Badge qui descend : joué dès l'affichage (≈2 s), un toucher ou Entrée passe.
  function openBadge(p) {
    var d = p.design, f = d.fiche || {}, env = $("env"), c2 = d.cadre === "c2", cat = p.category || "Participant";
    var org = f.organisateur || p.host_label || "", title = f.titre || p.event_title || "", name = (p.guest_name || "").trim();
    var acc = hex(((d.skin || {}).couleurs || {}).accent, "#00502c"), cc = catHex(p) || acc;
    var bg = c2 ? cc : "linear-gradient(135deg, var(--d-accent), var(--d-acc2))";   // hex validé ou valeur fixe
    var fg = c2 ? onColor(cc, []) : "var(--d-onacc)", strap = c2 ? cc : "var(--d-accentD)";
    var ini = name.split(/\s+/).slice(0, 2).map(function (x) { var m = x.match(/[A-Za-zÀ-ÖØ-öø-ÿ]/); return m ? m[0].toUpperCase() : ""; }).join("") || "✦";
    var txt = (org || title).toUpperCase(), band = [txt, txt, txt, txt, txt, txt].join("  ·  ");
    var col = 'style="background:' + bg + ';color:' + fg + '"';
    env.className = "hidden badge";
    env.innerHTML = '<div class="bdg-wrap"><div class="bdg" id="env-card" role="button" tabindex="0" aria-label="Passer l\'animation"><div class="bdg-drop"><div class="bdg-sw">'
      + '<div class="strap l" style="background-color:' + strap + '"><span>' + esc(band) + '</span></div>'
      + '<div class="strap r" style="background-color:' + strap + '"><span>' + esc(band) + '</span></div><div class="clip"></div>'
      + '<div class="bcard"><div class="hole"></div><div class="hd" ' + col + '>' + (org ? '<div class="o">' + esc(org) + '</div>' : "")
      + '<div class="t">' + esc(title) + '</div></div><div class="av">' + esc(ini) + '</div><div class="nm">' + esc(name) + '</div>'
      + (c2 ? '<div class="rlbar" ' + col + '>' + esc(cat) + '</div>' : '<div class="rl" ' + col + '>' + esc(cat) + '</div>')
      + '<div class="ft"><span>' + esc(shortDate(p)) + '</span><b>QR sur votre pass ↓</b></div></div>'
      + '</div></div></div></div>';
    var sc = Math.min(1.3, (window.innerHeight - 20) / 470, (window.innerWidth - 20) / 230);   // grand sur mobile, réduit si l'écran est petit
    if (sc !== 1) env.firstChild.style.transform = "scale(" + sc.toFixed(3) + ")";
    env.classList.remove("hidden"); env.classList.add("go");
    try { localStorage.setItem("goevent_env:" + token, "1"); } catch (e) {}   // jouée d'elle-même : vue dès l'affichage
    var over = false, t = setTimeout(done, 2150);
    function done() { if (over) return; over = true; clearTimeout(t); env.className = "hidden"; env.innerHTML = ""; }
    function skip() { if (over) return; env.classList.add("skip"); setTimeout(done, 260); }
    env.addEventListener("click", skip);
    $("env-card").addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); skip(); } });
  }

  // Règle d'entrée affichée sous le QR (places du pass ; séances : valable à chacune)
  function passRule(p) {
    var n = p.seats || 1, ppl = n + " personne" + (n > 1 ? "s" : "");
    if (p.multi_session) return "Valable à chaque séance, pour " + ppl + ".";
    return n > 1 ? "Valable pour " + ppl + " (une entrée chacune)." : "Une seule entrée.";
  }

  // Pass « ticket » façon maquette (mode design) : remplace le contenu de #pass.
  function fillTicket(p, offline) {
    var corp = p.design.famille === "corporate";
    var noQr = false, msg = null, cls = "warn";
    if (p.status === "partial") { msg = p.seats_used + " / " + p.seats + " déjà entré(s)" + (p.multi_session ? " pendant cette séance" : "") + " — pass encore valable."; }
    else if (p.status === "complete" && p.multi_session) { msg = "Déjà entré(e) pendant cette séance. Votre pass reste valable pour les séances suivantes."; cls = "ok"; }
    else if (p.status === "complete") { msg = "Pass déjà utilisé (" + p.seats_used + "/" + p.seats + ")."; }
    else if (p.status === "revoked") { msg = "Ce pass a été annulé par l'organisateur."; cls = "bad"; noQr = true; }
    else if (p.status === "cancelled") { msg = "Cet événement a été annulé."; cls = "bad"; noQr = true; }
    else if (p.status === "inactive") { msg = "Invitation en préparation. Revenez un peu plus tard."; noQr = true; }
    var stats = [["PLACES", String(p.seats)]];
    if (p.table) stats.push(["TABLE", p.table]);
    if (p.category) stats.push([corp ? "RÔLE" : "CATÉGORIE", p.category]);
    var statsHtml = stats.map(function (s) {
      return '<div class="tk-st"><div class="tk-stl">' + esc(s[0]) + '</div><div class="tk-stv">' + esc(s[1]) + '</div></div>';
    }).join("");
    var mid = noQr
      ? '<div class="tk-banner ' + cls + '">' + esc(msg) + '</div>'
      : (msg ? '<div class="tk-banner ' + cls + '">' + esc(msg) + '</div>' : '')
        + '<div class="tk-qrzone"><div class="tk-qr"><img id="qr" alt="QR Code d\'entrée"></div>'
        + '<div class="tk-scan"><div class="tk-scan-t">Scannez à l\'entrée</div>'
        + '<div class="tk-scan-s">Pass nominatif · valable hors ligne.<br>' + esc(passRule(p)) + '</div>'
        + '<span class="tk-pill">✓ Anti-fraude</span></div></div>';
    $("pass").className = "card ticket";
    $("pass").innerHTML =
        '<div class="tk-hd"' + (corp && (p.design.cadre === "c2" || isOfficial(p)) ? ' style="background:' + catColor(p) + '"' : '') + '><span class="tk-hd-l">'
      + (p.design.cadre === "c2" ? "ACCRÉDITATION" : corp ? "BADGE" : "PASS D'ENTRÉE") + '</span><span class="gomark2">GoEvent.</span></div>'
      + '<div class="tk-info"><div class="tk-eye">' + (corp ? "PARTICIPANT" : "INVITÉ") + '</div>'
      + '<div class="tk-name">' + esc(p.guest_name || "") + '</div>'
      + '<div class="tk-stats">' + statsHtml + '</div></div>'
      + '<div class="tk-perf"></div>'
      + mid
      + '<div class="tk-actions">'
      + '<a class="tkbtn" href="' + API + "/invitations/pass/" + encodeURIComponent(token) + '/calendar.ics">📅 Calendrier</a>'
      + (p.location ? '<a class="tkbtn" target="_blank" rel="noopener noreferrer" href="https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent(p.location) + '">📍 Itinéraire</a>' : "")
      + (offline ? '<span class="tk-off">Hors connexion</span>' : "")
      + '</div>';
    if (!noQr && typeof qrcode === "function") { var img = $("qr"); if (img) img.src = qrDataUrl(p.pass_url); }
  }

  // Jour J : à partir de 6 h avant le début (ou dès une entrée), le pass passe avant le faire-part.
  function passFirst(p) {
    if (p.status === "partial" || p.status === "complete") return true;
    if (!p.event_date) return false;
    var t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(p.event_date) ? p.event_date : p.event_date + "Z");
    return isFinite(t) && Date.now() >= t - 6 * 3600 * 1000;
  }
  function forLine(p) {
    var n = p.seats || 1, bits = [n + " place" + (n > 1 ? "s" : "")];
    if (p.table) bits.push("Table " + p.table);
    return p.guest_name ? '<p class="for-line">Pour <b>' + esc(p.guest_name) + '</b> · ' + esc(bits.join(" · ")) + '</p>' : "";
  }
  // Bouton flottant « Mon pass » : visible tant que le pass n'est pas à l'écran (et hors enveloppe)
  function passButton() {
    if (!("IntersectionObserver" in window) || $("to-pass")) return;
    var b = document.createElement("a");
    b.id = "to-pass"; b.className = "to-pass off"; b.href = "#pass"; b.textContent = "🎫 Mon pass";
    b.addEventListener("click", function (e) { e.preventDefault(); $("pass").scrollIntoView({ behavior: "smooth", block: "start" }); });
    document.body.appendChild(b);
    new IntersectionObserver(function (en) { b.classList.toggle("off", en[0].isIntersecting); }, { threshold: 0.25 }).observe($("pass"));
  }

  function renderDesign(p, offline) {
    applySkin(p.design.skin || {});
    $("loading").classList.add("hidden");
    var exp = $("exp");
    var first = passFirst(p);
    exp.innerHTML = (first ? "" : forLine(p)) + renderFairePart(p) + renderInfos(p) + renderProgramme(p);
    exp.classList.remove("hidden");
    fillTicket(p, offline);
    $("pass").classList.remove("hidden");
    if (first) exp.parentNode.insertBefore($("pass"), exp);         // jour J : le QR d'abord
    passButton();
    document.title = (p.event_title || "Invitation") + " | Invitation";
    // Enveloppe : à la PREMIÈRE ouverture d'un pass valide seulement. Jamais devant l'agent (déjà
    // ouverte, pass entamé, hors ligne) ni si l'appareil demande moins d'animations.
    // « Vue » n'est enregistré qu'au toucher : fermer la page avant d'ouvrir la laisse pour la prochaine fois.
    var seen = false;
    try { seen = localStorage.getItem("goevent_env:" + token) === "1"; } catch (e) {}
    var calm = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    var kind = (p.status === "valid" && !offline && !seen && !calm && !first) ? openingKind(p) : null;
    if (kind === "badge") openBadge(p);
    else if (kind) openEnvelope(p, kind === "official");
  }

  function renderPass(p, offline) {
    $("loading").classList.add("hidden");
    $("pass").classList.remove("hidden");
    fillPass(p, offline);
    document.title = (p.event_title || "Invitation") + " | Invitation";
  }

  var PASS_HTML = $("pass").innerHTML, PASS_CLASS = $("pass").className;
  function show(p, offline) {
    if (p && p.design && p.design.cadre) {
      try { renderDesign(p, offline); return; } catch (e) {
        // Repli : pass classique intact (balisage d'origine, sans habillage ni faire-part partiel)
        $("pass").innerHTML = PASS_HTML; $("pass").className = PASS_CLASS;
        $("exp").innerHTML = ""; $("exp").classList.add("hidden"); $("env").classList.add("hidden");
        document.body.classList.remove("design"); document.documentElement.removeAttribute("style");
        var tp = $("to-pass"); if (tp) tp.remove();
        var exp0 = $("exp"); if (exp0.nextElementSibling !== $("pass")) exp0.parentNode.insertBefore(exp0, $("pass"));
      }
    }
    renderPass(p, offline);
  }
  function fail() { $("loading").classList.add("hidden"); $("error").classList.remove("hidden"); }

  if (!token || !/^[A-Za-z0-9_-]{20,64}$/.test(token)) { fail(); return; }
  fetch(API + "/invitations/pass/" + encodeURIComponent(token), { cache: "no-store", credentials: "omit" })
    .then(function (r) {
      if (r.status === 404) { try { localStorage.removeItem(KEY); } catch (e) {} throw new Error("404"); }
      if (!r.ok) throw new Error("net");
      return r.json();
    })
    .then(function (p) { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch (e) {} show(p, false); })
    .catch(function (e) {
      var cached = null;
      try { cached = JSON.parse(localStorage.getItem(KEY) || "null"); } catch (x) {}
      if (e.message !== "404" && cached) show(cached, true); else fail();
    });
})();
